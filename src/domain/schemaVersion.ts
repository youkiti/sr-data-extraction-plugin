// SchemaVersions タブに対応する型（requirements.md §3.2）。追記型・1 行 = 1 版

export type OutcomesPerRequest = number | 'auto';

export function isOutcomesPerRequest(value: unknown): value is OutcomesPerRequest {
  return value === 'auto' || (typeof value === 'number' && Number.isInteger(value) && value >= 1);
}

export type SchemaCreatedByType = 'ai_draft' | 'user_edit' | 'pilot_revision';

export interface SchemaVersion {
  /** 1 から始まる版番号 */
  schemaVersion: number;
  /** 派生元の版。初版は null */
  parentVersion: number | null;
  /** 依拠した Protocol.version */
  protocolVersion: number;
  createdByType: SchemaCreatedByType;
  createdAt: string;
  createdBy: string;
  /** 改訂理由（例: パイロットで単位の揺れが判明） */
  note: string | null;
  /** アウトカムを小分けで聞くときの、自動設定（auto）または 1 依頼あたりの固定件数。未設定・null = オフ */
  outcomesPerRequest?: OutcomesPerRequest | null;
}
