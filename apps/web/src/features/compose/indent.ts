import { Extension, type CommandProps } from '@tiptap/react';

/** One indent step, in px. The server sanitizer allows `padding-left` on blocks. */
export const INDENT_STEP_PX = 24;
export const MAX_INDENT = 8;

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    indent: {
      /** Nests a list item, or indents the current paragraph/heading one step. */
      indent: () => ReturnType;
      /** Un-nests a list item, or removes one indent step. */
      outdent: () => ReturnType;
    };
  }
}

const TYPES = ['paragraph', 'heading'];

function shift(delta: 1 | -1) {
  return ({ editor, state, tr, dispatch }: CommandProps): boolean => {
    if (editor.isActive('listItem')) {
      return delta > 0
        ? editor.commands.sinkListItem('listItem')
        : editor.commands.liftListItem('listItem');
    }
    let changed = false;
    const { from, to } = state.selection;
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (!TYPES.includes(node.type.name)) return true;
      const current = Number(node.attrs.indent) || 0;
      const next = Math.max(0, Math.min(MAX_INDENT, current + delta));
      if (next !== current) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
        changed = true;
      }
      return false;
    });
    if (changed && dispatch) dispatch(tr);
    return changed;
  };
}

/**
 * Paragraph/heading indentation as inline `padding-left`, so it survives in the sent email.
 * Inside lists the same buttons nest and un-nest items instead.
 */
export const Indent = Extension.create({
  name: 'indent',

  addGlobalAttributes() {
    return [
      {
        types: TYPES,
        attributes: {
          indent: {
            default: 0,
            parseHTML: (el) => {
              const px = Number.parseInt(el.style.paddingLeft, 10);
              return Number.isFinite(px)
                ? Math.min(MAX_INDENT, Math.round(px / INDENT_STEP_PX))
                : 0;
            },
            renderHTML: (attrs) =>
              attrs.indent > 0 ? { style: `padding-left: ${attrs.indent * INDENT_STEP_PX}px` } : {},
          },
        },
      },
    ];
  },

  addCommands() {
    return { indent: () => shift(1), outdent: () => shift(-1) };
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => this.editor.commands.indent(),
      'Shift-Tab': () => this.editor.commands.outdent(),
    };
  },
});
