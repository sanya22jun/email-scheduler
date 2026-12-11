'use client';

import TextAlign from '@tiptap/extension-text-align';
import { FontSize, LineHeight, TextStyle } from '@tiptap/extension-text-style';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronsUpDown,
  IndentDecrease,
  IndentIncrease,
  Italic,
  List,
  ListOrdered,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Underline,
  Undo2,
} from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '@/components/ui';
import { cn } from '@/lib/cn';
import { Indent } from './indent';

/** Font sizes offered by the "Tт" menu; '' = the default size. */
export const FONT_SIZES = [
  { value: '12px', label: 'Small' },
  { value: '', label: 'Normal' },
  { value: '18px', label: 'Large' },
  { value: '24px', label: 'Huge' },
] as const;

export const LINE_HEIGHTS = [
  { value: '', label: 'Default' },
  { value: '1.15', label: '1.15' },
  { value: '1.5', label: '1.5' },
  { value: '2', label: 'Double' },
] as const;

const ALIGNMENTS = [
  { value: 'left', label: 'Left', icon: <AlignLeft /> },
  { value: 'center', label: 'Center', icon: <AlignCenter /> },
  { value: 'right', label: 'Right', icon: <AlignRight /> },
  { value: 'justify', label: 'Justify', icon: <AlignJustify /> },
] as const;

export interface RichTextEditorProps {
  /** Called with the HTML on every change; '' when the editor is empty. */
  onChange: (html: string) => void;
  placeholder?: string;
  invalid?: boolean;
  /** id of the element that describes the field (e.g. its error message). */
  describedBy?: string;
}

/** The compose body (frames 5–7): Tiptap with the toolbar from plan §13.1. */
export function RichTextEditor({
  onChange,
  placeholder = 'Type Your Reply...',
  invalid = false,
  describedBy,
}: RichTextEditorProps) {
  const labelId = useId();
  const editor = useEditor({
    // Rendered on the client only; avoids a server/client HTML mismatch.
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        code: false,
        codeBlock: false,
        horizontalRule: false,
        link: { openOnClick: false, autolink: true, protocols: ['mailto'] },
      }),
      TextStyle,
      FontSize,
      LineHeight,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Indent,
    ],
    editorProps: {
      attributes: {
        class: 'rich-text min-h-[320px] px-4 pt-3 pb-6 text-sm text-ink outline-none',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-labelledby': labelId,
        ...(describedBy ? { 'aria-describedby': describedBy } : {}),
      },
    },
    onUpdate: ({ editor: e }) => onChange(e.isEmpty ? '' : e.getHTML()),
  });

  return (
    <div
      className={cn(
        'rounded-xl bg-panel p-2.5 transition-shadow focus-within:ring-2 focus-within:ring-brand/20',
        invalid && 'ring-2 ring-failed-fg/30',
      )}
    >
      <span id={labelId} className="sr-only">
        Message
      </span>
      {/* Mounted only once the editor exists: useEditorState snapshots the editor it starts with. */}
      {editor ? (
        <Toolbar editor={editor} />
      ) : (
        <div className="h-10 rounded-full bg-surface" aria-hidden />
      )}
      <div className="relative">
        {editor?.isEmpty ? (
          <span
            aria-hidden
            className="pointer-events-none absolute top-3 left-4 text-sm text-ink-faint"
          >
            {placeholder}
          </span>
        ) : null}
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

function ToolButton({
  label,
  active = false,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      // Keep the editor's selection: a toolbar click must not steal focus first.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        'inline-flex size-8 items-center justify-center rounded-md text-ink-soft transition-colors [&_svg]:size-[18px]',
        'hover:bg-field hover:text-ink focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-40',
        active && 'bg-brand-soft text-ink',
      )}
    >
      {children}
    </button>
  );
}

const Divider = () => <span aria-hidden className="mx-1.5 h-5 w-px bg-line" />;

function MenuTool({
  label,
  trigger,
  value,
  options,
  onSelect,
}: {
  label: string;
  trigger: ReactNode;
  value: string;
  options: readonly { value: string; label: string; icon?: ReactNode }[];
  onSelect: (value: string) => void;
}) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          onMouseDown={(e) => e.preventDefault()}
          className="inline-flex h-8 items-center gap-0.5 rounded-md px-1.5 text-ink-soft transition-colors hover:bg-field hover:text-ink focus-visible:outline-2 focus-visible:outline-brand data-[state=open]:bg-field [&_svg]:size-[18px]"
        >
          {trigger}
        </button>
      </MenuTrigger>
      <MenuContent align="start" onCloseAutoFocus={(e) => e.preventDefault()}>
        <MenuRadioGroup value={value} onValueChange={onSelect}>
          {options.map((o) => (
            <MenuRadioItem key={o.value || 'default'} value={o.value}>
              <span className="flex items-center gap-2 [&_svg]:size-4">
                {o.icon}
                {o.label}
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e
        ? {
            bold: e.isActive('bold'),
            italic: e.isActive('italic'),
            underline: e.isActive('underline'),
            strike: e.isActive('strike'),
            ordered: e.isActive('orderedList'),
            bullet: e.isActive('bulletList'),
            quote: e.isActive('blockquote'),
            fontSize: (e.getAttributes('textStyle').fontSize as string | undefined) ?? '',
            lineHeight: (e.getAttributes('textStyle').lineHeight as string | undefined) ?? '',
            align: ALIGNMENTS.find((a) => e.isActive({ textAlign: a.value }))?.value ?? 'left',
            canUndo: e.can().undo(),
            canRedo: e.can().redo(),
          }
        : null,
  });

  if (!state) return null;
  const chain = () => editor.chain().focus();
  const alignIcon = ALIGNMENTS.find((a) => a.value === state.align)?.icon ?? <AlignLeft />;

  return (
    <div
      role="toolbar"
      aria-label="Formatting"
      className="flex flex-wrap items-center gap-0.5 rounded-full bg-surface px-3 py-1"
    >
      <ToolButton label="Undo" disabled={!state.canUndo} onClick={() => chain().undo().run()}>
        <Undo2 />
      </ToolButton>
      <ToolButton label="Redo" disabled={!state.canRedo} onClick={() => chain().redo().run()}>
        <Redo2 />
      </ToolButton>
      <Divider />
      <MenuTool
        label="Text size"
        trigger={
          <>
            <span className="text-[15px] leading-none font-medium tracking-tight">
              T<span className="text-[11px]">T</span>
            </span>
            <ChevronsUpDown className="!size-3" />
          </>
        }
        value={state.fontSize}
        options={FONT_SIZES}
        onSelect={(v) => (v ? chain().setFontSize(v).run() : chain().unsetFontSize().run())}
      />
      <Divider />
      <ToolButton label="Bold" active={state.bold} onClick={() => chain().toggleBold().run()}>
        <Bold />
      </ToolButton>
      <ToolButton label="Italic" active={state.italic} onClick={() => chain().toggleItalic().run()}>
        <Italic />
      </ToolButton>
      <ToolButton
        label="Underline"
        active={state.underline}
        onClick={() => chain().toggleUnderline().run()}
      >
        <Underline />
      </ToolButton>
      <Divider />
      <MenuTool
        label="Align"
        trigger={alignIcon}
        value={state.align}
        options={ALIGNMENTS}
        onSelect={(v) => chain().setTextAlign(v).run()}
      />
      <MenuTool
        label="Line height"
        trigger={<ChevronsUpDown />}
        value={state.lineHeight}
        options={LINE_HEIGHTS}
        onSelect={(v) => (v ? chain().setLineHeight(v).run() : chain().unsetLineHeight().run())}
      />
      <Divider />
      <ToolButton
        label="Numbered list"
        active={state.ordered}
        onClick={() => chain().toggleOrderedList().run()}
      >
        <ListOrdered />
      </ToolButton>
      <ToolButton
        label="Bulleted list"
        active={state.bullet}
        onClick={() => chain().toggleBulletList().run()}
      >
        <List />
      </ToolButton>
      <ToolButton label="Indent" onClick={() => chain().indent().run()}>
        <IndentIncrease />
      </ToolButton>
      <ToolButton label="Outdent" onClick={() => chain().outdent().run()}>
        <IndentDecrease />
      </ToolButton>
      <ToolButton
        label="Quote"
        active={state.quote}
        onClick={() => chain().toggleBlockquote().run()}
      >
        <Quote />
      </ToolButton>
      <ToolButton
        label="Clear formatting"
        onClick={() => chain().unsetAllMarks().clearNodes().unsetTextAlign().run()}
      >
        <RemoveFormatting />
      </ToolButton>
      <Divider />
      <ToolButton
        label="Strikethrough"
        active={state.strike}
        onClick={() => chain().toggleStrike().run()}
      >
        <Strikethrough />
      </ToolButton>
    </div>
  );
}
