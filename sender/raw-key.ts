// The raw key layout, public: the sender fixes each batch's key with rawKey()
// at the cut; bitloops' ingest accepts only keys of this form. dt, hr and time are the batch's cut time in UTC,
// fixed at the cut, so a retry lands on the same key.

export const RAW_PREFIX = "raw/v1/";

export const RAW_KINDS = ["request", "engine", "chat", "tool_log", "upload", "judge_log", "handout"] as const;
export type RawKind = (typeof RAW_KINDS)[number];

// Exactly one of ws or user, or neither (an org-wide event such as an account tool_log line).
export type RawScope = { org: string; ws?: string; user?: string };

export type RawBatch = {
  scope: RawScope;
  kind: RawKind;
  cutAt: Date; // when the batch was cut, never when it arrived
  writer: string; // the sender or job that cut it; no "-", which separates the key's last parts
  batchId: string; // any id fixed at the cut and kept with the batch (a uuid, or a content hash)
};

const ID = /^[A-Za-z0-9_.-]{1,128}$/;
const WRITER = /^[A-Za-z0-9_.]{1,64}$/;

function id(name: string, v: string, re = ID): string {
  if (!re.test(v) || v === "." || v === "..") throw new Error(`raw key: bad ${name}: ${JSON.stringify(v)}`);
  return v;
}

export function rawKey(b: RawBatch): string {
  const { scope, kind, cutAt } = b;
  if (!(RAW_KINDS as readonly string[]).includes(kind)) throw new Error(`raw key: unknown kind: ${kind}`);
  if (scope.ws !== undefined && scope.user !== undefined) throw new Error("raw key: ws and user both set");
  if (Number.isNaN(cutAt.getTime())) throw new Error("raw key: bad cut time");
  const iso = cutAt.toISOString(); // 2026-12-07T10:04:05.123Z
  const dt = iso.slice(0, 10);
  const hr = iso.slice(11, 13);
  const time = iso.slice(11, 23).replace(/[:.]/g, ""); // HHMMSSmmm
  const where =
    scope.ws !== undefined ? `ws=${id("ws", scope.ws)}/` : scope.user !== undefined ? `user=${id("user", scope.user)}/` : "";
  return (
    `${RAW_PREFIX}org=${id("org", scope.org)}/${where}kind=${kind}/dt=${dt}/hr=${hr}/` +
    `${time}-${id("writer", b.writer, WRITER)}-${id("batchId", b.batchId)}.jsonl.zst`
  );
}
