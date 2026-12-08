import { STEP_STATUS_LABELS, type StepStatusCode } from '@qlns/shared';

/** Ghi chú tình trạng một bước: in nghiêng, màu theo tình trạng. */
export function StepNote({
  status,
  needsReview,
  missingEvidence = false,
}: {
  status: StepStatusCode;
  needsReview: boolean;
  missingEvidence?: boolean;
}) {
  const text = needsReview
    ? 'Cần rà soát'
    : missingEvidence
      ? 'Thiếu minh chứng'
      : STEP_STATUS_LABELS[status];
  const color =
    needsReview || missingEvidence
      ? '#d4291c'
      : status === 'DRAFTING'
        ? '#316aff'
        : status === 'NOT_STARTED'
          ? '#8c94a8'
          : undefined;
  return <span style={{ color, fontStyle: 'italic' }}>{text}</span>;
}
