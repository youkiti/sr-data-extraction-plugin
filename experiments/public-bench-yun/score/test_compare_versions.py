"""外部 checkout を使わない合成データによる比較の検査。"""
import copy
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import compare_versions as comparison


class Calculator:
    def __init__(self, task):
        self.task = task

    def _MetricsCalculator__calculate_exact_match_accuracy(self, records):
        return {"total": sum(row["matched"] for row in records) / len(records)}

    def calculate_metrics(self, records):
        return {"exact_match_accuracy": self._MetricsCalculator__calculate_exact_match_accuracy(records)}


def fixture(monkeypatch):
    def build_record(row, outputs, task, utils):
        return {"pmcid": row["pmcid"], "matched": outputs[comparison.scoring.FIELDS[task][0]] == 1}
    monkeypatch.setattr(comparison.scoring, "build_record", build_record)
    gold = [{"id": i, "pmcid": (i + 1) // 2, "split": "TEST", "outcome_type": kind}
            for i, kind in enumerate(["binary", "continuous", "binary", "continuous"], 1)]
    icos = [{"id": row["id"], "pmcid": row["pmcid"], "outcomeType": row["outcome_type"],
             "fields": {field: {"value": 1} for field in comparison.scoring.FIELDS[
                 "binary_outcomes" if row["outcome_type"] == "binary" else "continuous_outcomes"]}} for row in gold]
    entry = {"file": "synthetic.json", "document": {"icos": icos, "model": "model", "condition": "M", "promptVersion": 17},
             "stats": {"quotes": {"byRct": {"1": {"quoted": 1, "anchored": 1}, "2": {"quoted": 1, "anchored": 1}}}}}
    draws = {"pmcids": [1, 2], "replicates": 3, "draws": [[0, 0], [0, 1], [1, 1]]}
    return entry, gold, draws


def test_identical(monkeypatch):
    entry, gold, draws = fixture(monkeypatch)
    result = comparison.compare([[entry], [copy.deepcopy(entry)]], gold, draws, Calculator, None)
    for task in result["tasks"].values():
        assert task["difference"]["point"] == 0
        assert task["difference"]["lower"] == task["difference"]["upper"] == 0
    anchor = result["anchorSuccess"]["difference"]
    assert anchor["point"] == anchor["lower"] == anchor["upper"] == 0
    assert result["verdict"]["regression"] == "no"
    assert result["perFile"]["v17"][0]["derivations"]["cells"] == 0


def test_pooling(monkeypatch):
    good, gold, draws = fixture(monkeypatch)
    bad = copy.deepcopy(good)
    for ico in bad["document"]["icos"]:
        for field in ico["fields"].values():
            field["value"] = 0
    bad["stats"]["quotes"]["byRct"]["1"] = {"quoted": 3, "anchored": 0}
    bad["stats"]["quotes"]["byRct"]["2"] = {"quoted": 3, "anchored": 0}
    result = comparison.compare([[good, bad], [good]], gold, draws, Calculator, None)
    for task in result["tasks"].values():
        assert task["v17"]["mean"] == 0.5
        assert task["v17"]["min"] == 0 and task["v17"]["max"] == 1
        assert task["difference"]["point"] == 0.5
        assert task["difference"]["lower"] == task["difference"]["upper"] == 0.5
    assert result["anchorSuccess"]["v17"]["pooled"] == 0.25
    assert result["anchorSuccess"]["difference"]["point"] == 0.75


def test_refusals(monkeypatch):
    entry, gold, draws = fixture(monkeypatch)
    def refused(sides):
        try:
            comparison.compare(sides, gold, draws, Calculator, None)
        except ValueError:
            return
        assert False, "不整合の入力を拒否する必要があります"
    for key, value in [("model", "other"), ("condition", "P")]:
        other = copy.deepcopy(entry)
        other["document"][key] = value
        refused([[entry], [other]])
    other = copy.deepcopy(entry)
    other["document"]["icos"].pop()
    refused([[entry], [other]])
    other = copy.deepcopy(entry)
    other["document"]["icos"].append(copy.deepcopy(other["document"]["icos"][0]))
    refused([[entry], [other]])
    other = copy.deepcopy(entry)
    other["document"]["promptVersion"] = 18
    refused([[entry, other], [entry]])
    other = copy.deepcopy(entry)
    del other["stats"]["quotes"]["byRct"]
    refused([[entry], [other]])
    refused([[], [entry]])


def test_empty_task_draws(monkeypatch):
    entry, gold, draws = fixture(monkeypatch)
    for row, ico in zip(gold, entry["document"]["icos"]):
        if row["pmcid"] == 2:
            row["outcome_type"] = ico["outcomeType"] = "binary"
            ico["fields"] = {field: {"value": 1} for field in comparison.scoring.FIELDS["binary_outcomes"]}
    result = comparison.compare([[entry], [entry]], gold, draws, Calculator, None)
    assert result["tasks"]["continuous_outcomes"]["difference"]["skipped"] == 1
    assert result["tasks"]["binary_outcomes"]["difference"]["skipped"] == 0


def test_verdict_boundary():
    assert comparison.anchor_verdict({"point": -0.02, "lower": -0.03}) == {
        "anchor": True, "reference": False, "regression": "no"}
    assert comparison.anchor_verdict({"point": -0.020001, "lower": -0.03})["regression"] == "yes"


def test_anchor_draw_multiplicity_and_derivations(monkeypatch):
    good, gold, draws = fixture(monkeypatch)
    other = copy.deepcopy(good)
    other["document"]["promptVersion"] = 18
    other["stats"]["quotes"]["byRct"] = {
        "1": {"quoted": 3, "anchored": 0}, "2": {"quoted": 1, "anchored": 1}}
    other["stats"]["derivations"] = {"cells": 2, "recomputeMatch": 1, "allInputsAnchored": 0}
    result = comparison.compare([[good], [other]], gold, draws, Calculator, None)
    anchor = result["anchorSuccess"]["difference"]
    assert anchor["point"] == -0.75
    # 抽出 [0,0] は -1、[0,1] は -0.75、[1,1] は 0。
    assert abs(anchor["lower"] - (-0.9875)) < 1e-12
    assert abs(anchor["upper"] - (-0.0375)) < 1e-12
    derivations = result["perFile"]["v18"][0]["derivations"]
    assert derivations["recomputeMatchShare"] == 0.5
    assert derivations["allInputsAnchoredShare"] == 0
