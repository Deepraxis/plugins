// Compatibility with CLI releases that included operator guidance in the text.
// New clients already provide a display-ready notice. Never parse sender copy as commands.
export function letterPrompt(raw) {
  const notice = raw.trim();
  const old = /^你有 (\d+) 封新信：.*。用 (?:praxis-agent\.inbox|praxis_assume_inbox)（action "read"）读取并处理/s.exec(notice);
  if (old) return `你有 ${old[1]} 封未读信。`;
  if (notice.startsWith("⏰ ") || notice.startsWith("【") || notice.startsWith("[")) return notice;
  return notice.replace(/[， ]?处理完再在后台运行 (?:praxis-agent|praxis agent) events wait。$/, "")
    .replace(/，ond_[\w-]+）/g, "）");
}
