// Turns Atlassian Document Format (ADF) into plain text.
const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'taskItem', 'codeBlock', 'blockquote', 'rule', 'tableRow']);

export function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).join('');
  let own = '';
  if (node.type === 'text') own = node.text || '';
  else if (node.type === 'mention') own = node.attrs?.text || '';
  else if (node.type === 'hardBreak') own = '\n';
  else if (node.type === 'inlineCard') own = node.attrs?.url || '';
  return own + adfToText(node.content || []) + (BLOCKS.has(node.type) ? '\n' : '');
}

export function hasTaskList(node) {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(hasTaskList);
  return node.type === 'taskList' || hasTaskList(node.content);
}

export function textToAdf(text) {
  return {
    type: 'doc',
    version: 1,
    content: text.split('\n').map((line) => ({
      type: 'paragraph',
      content: line ? [{ type: 'text', text: line }] : [],
    })),
  };
}
