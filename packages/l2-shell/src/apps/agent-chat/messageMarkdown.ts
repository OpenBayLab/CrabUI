import MarkdownIt from "markdown-it";

export const messageMarkdown = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
});

// Markdown 会把 Windows 隐藏目录前的反斜杠当作标点转义，例如 e2e\.tmp。
messageMarkdown.inline.ruler.before("escape", "windows_path", (state, silent) => {
  const { src, pos, posMax } = state;
  if (src[pos] !== "\\") return false;
  const drive = /(?:^|[^a-z0-9])[a-z]:$/i.test(src.slice(Math.max(0, pos - 3), pos));
  const rest = src.slice(pos, posMax);
  const device = /^\\\\\?\\(?:[a-z]:|UNC)(?=\\)/i.exec(rest);
  const unc = !drive && /^\\\\[^\s\\/:*?"<>|]+\\/.test(rest);
  if (!drive && !unc && !device) return false;
  const start = pos + (device?.[0].length ?? (unc ? 1 : 0));
  const prefix = /^\\(?:[^\\/:*?"<>|\r\n\x60]+(?<!\s)\\)*[^\s\\/:*?"<>|\x60[\]()]*/.exec(src.slice(start, posMax));
  if (!prefix) return false;
  state.pos = start + prefix[0].length;
  if (!silent) state.pending += src.slice(pos, state.pos);
  return true;
});
