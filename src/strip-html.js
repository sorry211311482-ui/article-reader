// 实体解码表：issue #4 要求解码的 6 个实体。
const ENTITY_MAP = new Map([
  ['&amp;', '&'],
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&quot;', '"'],
  ['&#39;', "'"],
  ['&nbsp;', '\u00a0'],
]);

// 一次扫描完成解码，避免 &amp;lt; 被二次解码成 <。
const ENTITY_PATTERN = /&(?:amp|lt|gt|quot|#39|nbsp);/g;

// HTML 注释可以跨行，先于标签移除。
const COMMENT_PATTERN = /<!--[\s\S]*?-->/g;

// 标签允许带引号属性（属性值里可以出现 >），也覆盖 <br/> 这类自闭合标签。
const TAG_PATTERN = /<(?:[^>"']|"[^"]*"|'[^']*')*>/g;

// 连续空白（含解码后的 &nbsp;）折叠成一个普通空格。
const WHITESPACE_PATTERN = /\s+/g;

/**
 * 把一段 HTML 片段转成纯文本。
 *
 * @param {string} html HTML 片段
 * @returns {string} 纯文本
 */
export function stripHtml(html) {
  return html
    .replace(COMMENT_PATTERN, '')
    .replace(TAG_PATTERN, '')
    .replace(ENTITY_PATTERN, (entity) => ENTITY_MAP.get(entity))
    .replace(WHITESPACE_PATTERN, ' ')
    .trim();
}
