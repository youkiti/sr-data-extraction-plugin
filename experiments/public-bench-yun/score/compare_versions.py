"""同じ RCT 復元抽出を使い、プロンプト版数の対応差を求める。"""
import argparse
import contextlib
import io
import json
from pathlib import Path
import statistics
import sys

import score_yun as scoring


def ratio(numerator, denominator):
    return numerator / denominator if denominator else None


def spread(values):
    numbers = [value for value in values if value is not None]
    return {"min": min(numbers) if numbers else None,
            "max": max(numbers) if numbers else None,
            "sd": statistics.stdev(numbers) if len(numbers) > 1 else None}


def interval(point, samples, draws):
    import numpy as np
    lower, upper = np.quantile(samples, [0.025, 0.975]).tolist() if samples else (None, None)
    return {"point": point, "lower": lower, "upper": upper,
            "replicates": len(samples), "skipped": len(draws["draws"]) - len(samples)}


def validate_inputs(sides, gold, draws):
    if any(not side for side in sides):
        raise ValueError("両版に 1 ファイル以上が必要です")
    baseline = sides[0][0]["document"]
    expected_ids = {ico["id"] for ico in baseline["icos"]}
    pmcids = scoring.validate_pmcids(list({ico["pmcid"] for ico in baseline["icos"]}))
    scoring.validate_draws(draws, pmcids)
    seen = set()
    for expected_version, side in zip((17, 18), sides):
        if len(side) < 3:
            print(f"警告: 版数 {expected_version} の入力は {len(side)} 回です（推奨 3 回以上）", file=sys.stderr)
        versions = {entry["document"].get("promptVersion") for entry in side}
        if versions != {expected_version} or any(type(version) is not int for version in versions):
            raise ValueError("プロンプト版数が混在・欠落または指定側と不一致です")
        for entry in side:
            resolved = Path(entry["file"]).resolve()
            if resolved in seen:
                raise ValueError(f"records ファイルが重複しています: {resolved}")
            seen.add(resolved)
            doc = entry["document"]
            if doc["condition"] != baseline["condition"] or doc["model"] != baseline["model"]:
                raise ValueError("条件またはモデルが一致しません")
            if {ico["id"] for ico in doc["icos"]} != expected_ids:
                raise ValueError("ICO id 集合が一致しません")
            scoring.validate_icos(gold, doc["icos"], pmcids)
            by_rct = entry["stats"].get("quotes", {}).get("byRct")
            if not isinstance(by_rct, dict) or set(by_rct) != {str(pmcid) for pmcid in pmcids}:
                raise ValueError("stats の quotes.byRct が RCT 集合と一致しません。保存済み run を再変換してください")
            for counts in by_rct.values():
                quoted, anchored = counts.get("quoted"), counts.get("anchored")
                if (type(quoted) is not int or type(anchored) is not int
                        or not 0 <= anchored <= quoted):
                    raise ValueError("stats の引用件数が不正です")
    return pmcids


def anchor_rate(side, pmcids):
    quoted = anchored = 0
    for entry in side:
        for pmcid in pmcids:
            counts = entry["stats"]["quotes"]["byRct"][str(pmcid)]
            quoted += counts["quoted"]
            anchored += counts["anchored"]
    return ratio(anchored, quoted)


def anchor_verdict(difference):
    passed = difference["point"] is not None and difference["point"] >= -0.02 - 1e-9
    return {"anchor": passed, "reference": difference["lower"] is not None and difference["lower"] >= -0.02 - 1e-9,
            "regression": "no" if passed else "yes"}


def derivation_stats(stats):
    saved = stats.get("derivations", {})
    counts = {key: saved.get(key, 0) for key in ("values", "records", "recomputeMatch", "allInputsAnchored")}
    return {**counts, "recomputeMatchShare": ratio(counts["recomputeMatch"], counts["records"]),
            "allInputsAnchoredShare": ratio(counts["allInputsAnchored"], counts["records"])}


def compare(sides, gold, draws, calculator_class, utils):
    pmcids = validate_inputs(sides, gold, draws)
    per_file = [[], []]
    prepared = []
    for side_index, side in enumerate(sides):
        side_records = []
        for entry in side:
            doc, stats = entry["document"], entry["stats"]
            expected, by_id = scoring.validate_icos(gold, doc["icos"], pmcids)
            records_by_task = {}
            exact = {}
            for task, outcome_type in scoring.TYPES.items():
                with contextlib.redirect_stdout(io.StringIO()):
                    records = [scoring.build_record(row, {field: by_id[row["id"]]["fields"][field]["value"]
                                                           for field in scoring.FIELDS[task]}, task, utils)
                               for row in expected if row["outcome_type"] == outcome_type]
                    calculator = calculator_class(task)
                records_by_task[task] = {}
                for record in records:
                    records_by_task[task].setdefault(record["pmcid"], []).append(record)
                exact[task] = (scoring.calculate(calculator, records)["exact_match_accuracy"]["total"]
                               if records else None)
            side_records.append(records_by_task)
            costs = stats.get("cost", {})
            elapsed = stats.get("elapsed", {}).get("elapsedAllAttempts", {})
            per_file[side_index].append({"file": entry.get("file"), "label": doc.get("label"),
                "promptVersion": doc["promptVersion"], "exactMatch": exact,
                "anchorSuccessRate": anchor_rate([entry], pmcids),
                "icos": len(doc["icos"]), "rcts": len(pmcids),
                "derivations": derivation_stats(stats),
                "reportCostPerRct": (costs.get("reportCostUsd") or {}).get("perRctMean"),
                "listCostPerRct": (costs.get("listCostUsd") or {}).get("perRctMean"),
                "elapsedAllAttemptsMedian": elapsed.get("median"),
                "elapsedAllAttemptsMean": elapsed.get("mean")})
        prepared.append(side_records)
    tasks = {}
    for task in scoring.TYPES:
        values = [[entry["exactMatch"][task] for entry in side] for side in per_file]
        points = [statistics.mean(side) if all(value is not None for value in side) else None for side in values]
        samples = []
        for draw in draws["draws"]:
            means = []
            for side in prepared:
                totals = []
                for records in side:
                    sample = scoring.concatenate_draw(records[task], pmcids, draw)
                    if not sample:
                        break
                    # 既存の区間計算と同じく、点推定不能な別指標のゼロ除算を避ける。
                    with contextlib.redirect_stdout(io.StringIO()):
                        calculator = calculator_class(task)
                        exact = calculator._MetricsCalculator__calculate_exact_match_accuracy(sample)
                    totals.append(exact["total"])
                if len(totals) != len(side):
                    break
                means.append(statistics.mean(totals))
            if len(means) == 2:
                samples.append(means[1] - means[0])
        tasks[task] = {"v17": {"mean": points[0], **spread(values[0])},
                       "v18": {"mean": points[1], **spread(values[1])},
                       "difference": interval(points[1] - points[0] if None not in points else None, samples, draws)}
    anchor_points = [anchor_rate(side, pmcids) for side in sides]
    anchor_samples = []
    for draw in draws["draws"]:
        selected = [pmcids[index] for index in draw]
        a, b = (anchor_rate(side, selected) for side in sides)
        if a is not None and b is not None:
            anchor_samples.append(b - a)
    anchor_difference = interval(anchor_points[1] - anchor_points[0] if None not in anchor_points else None,
                                 anchor_samples, draws)
    return {"inputs": {"condition": sides[0][0]["document"]["condition"], "model": sides[0][0]["document"]["model"],
                       "rcts": len(pmcids), "icos": len(sides[0][0]["document"]["icos"]),
                       "drawReplicates": draws["replicates"], "runsPerVersion": [len(side) for side in sides]},
            "perFile": {"v17": per_file[0], "v18": per_file[1]}, "tasks": tasks,
            "anchorSuccess": {"v17": {"pooled": anchor_points[0], **spread([entry["anchorSuccessRate"] for entry in per_file[0]])},
                              "v18": {"pooled": anchor_points[1], **spread([entry["anchorSuccessRate"] for entry in per_file[1]])},
                              "difference": anchor_difference},
            "verdict": anchor_verdict(anchor_difference)}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--yun-root", required=True, type=Path)
    parser.add_argument("--draws", required=True, type=Path)
    parser.add_argument("--v17", action="append", required=True, type=Path)
    parser.add_argument("--v18", action="append", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args(argv)
    scoring.assert_yun_checkout(args.yun_root.resolve())
    calculator, utils = scoring.upstream(args.yun_root.resolve())
    sides = [[{"file": str(file.resolve()), "document": scoring.load_json(file),
               "stats": scoring.load_json(file.with_suffix(".stats.json"))} for file in files]
             for files in (args.v17, args.v18)]
    result = compare(sides, scoring.load_json(args.yun_root / "evaluation/data/annotated_rct_dataset.json"),
                     scoring.load_json(args.draws), calculator, utils)
    result["inputs"].update({"drawsFile": str(args.draws), "drawsSha256": scoring.sha256(args.draws)})
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f'regression: {result["verdict"]["regression"]}')
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, KeyError, OSError) as error:
        print(f"比較を中止しました: {error}", file=sys.stderr)
        sys.exit(1)
