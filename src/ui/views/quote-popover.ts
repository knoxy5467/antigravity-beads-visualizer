// @scry.entry
// id: src.ui-quote-popover~94d00df9
// kind: code
// summary: >-
//   Render a highlight-only mini modal for quoting, commenting, or asking side questions in chat.
//   Also: ui, quote-popover, selection, highlight, side-question, inline-comment
// status: active
// weight: 0.9
// tags: ["topic:ui", "ui", "scope:src", "src", "quote-popover", "typescript"]
// rationale: >-
//   Matches Antigravity Desktop highlight quoting with Quote, Comment, and Ask a side question actions.
// applies: quoting highlighted text, adding inline comments, asking side questions
// seeded_questions:
//   - "How does SelectionQuotePopover show Quote, Comment, and Ask a side question on highlight?"
//   - "src/ui/views/quote-popover.ts SelectionQuotePopover"
// extras:
//   code_hash: e2a969c04d60375f
// @scry.entry.end

export interface SelectionQuotePopoverCallbacks {
  onQuote: (text: string, label?: string) => void | Promise<void>;
  onAddComment?: (text: string, comment: string, label?: string) => void | Promise<void>;
  onAsk: (
    text: string,
    question: string,
    target: 'current' | 'new',
    label?: string
  ) => void | Promise<void>;
}

/**
 * Manage a highlight-only mini modal for quoting, commenting, or asking side questions.
 */
export class SelectionQuotePopover {
  readonly #root: HTMLDivElement;
  readonly #askRow: HTMLDivElement;
  readonly #questionInput: HTMLInputElement;
  readonly #addCommentBtn: HTMLButtonElement;
  readonly #sendCurrentBtn: HTMLButtonElement;
  readonly #sendNewBtn: HTMLButtonElement;
  readonly #callbacks: SelectionQuotePopoverCallbacks;
  #activeText = '';
  #activeLabel?: string;

  constructor(callbacks: SelectionQuotePopoverCallbacks) {
    this.#callbacks = callbacks;

    this.#root = document.createElement('div');
    this.#root.className = 'bv-selection-popover is-hidden';
    this.#root.setAttribute('data-testid', 'bv-selection-popover');

    const actionRow = document.createElement('div');
    actionRow.className = 'bv-popover-actions';

    const quoteBtn = document.createElement('button');
    quoteBtn.type = 'button';
    quoteBtn.className = 'bv-btn bv-btn-sm bv-btn-primary';
    quoteBtn.textContent = 'Quote';
    quoteBtn.setAttribute('data-testid', 'bv-popover-quote');
    quoteBtn.addEventListener('click', () => {
      const text = this.#activeText;
      const label = this.#activeLabel;
      this.close(true);
      if (text) {
        void this.#callbacks.onQuote(text, label);
      }
    });

    const commentBtn = document.createElement('button');
    commentBtn.type = 'button';
    commentBtn.className = 'bv-btn bv-btn-sm';
    commentBtn.textContent = 'Comment';
    commentBtn.setAttribute('data-testid', 'bv-popover-comment');
    commentBtn.addEventListener('click', () => {
      this.openInputRow('comment');
    });

    const askBtn = document.createElement('button');
    askBtn.type = 'button';
    askBtn.className = 'bv-btn bv-btn-sm';
    askBtn.textContent = 'Ask a side question';
    askBtn.setAttribute('data-testid', 'bv-popover-ask');
    askBtn.addEventListener('click', () => {
      this.openInputRow('ask');
    });

    actionRow.append(quoteBtn, commentBtn, askBtn);

    this.#askRow = document.createElement('div');
    this.#askRow.className = 'bv-popover-ask-row is-hidden';

    this.#questionInput = document.createElement('input');
    this.#questionInput.type = 'text';
    this.#questionInput.className = 'bv-input bv-popover-input';
    this.#questionInput.placeholder = 'Ask a side question...';
    this.#questionInput.setAttribute('data-testid', 'bv-popover-question-input');
    this.#questionInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (!this.#addCommentBtn.classList.contains('is-hidden')) {
          this.submitInlineComment();
        } else {
          this.submitQuestion('new');
        }
      }
    });

    const sendRow = document.createElement('div');
    sendRow.className = 'bv-popover-send-row';

    this.#addCommentBtn = document.createElement('button');
    this.#addCommentBtn.type = 'button';
    this.#addCommentBtn.className = 'bv-btn bv-btn-sm bv-btn-primary';
    this.#addCommentBtn.textContent = 'Add Comment';
    this.#addCommentBtn.setAttribute('data-testid', 'bv-popover-add-comment');
    this.#addCommentBtn.addEventListener('click', () => this.submitInlineComment());

    this.#sendCurrentBtn = document.createElement('button');
    this.#sendCurrentBtn.type = 'button';
    this.#sendCurrentBtn.className = 'bv-btn bv-btn-sm';
    this.#sendCurrentBtn.textContent = 'In Chat';
    this.#sendCurrentBtn.setAttribute('data-testid', 'bv-popover-send-current');
    this.#sendCurrentBtn.addEventListener('click', () => this.submitQuestion('current'));

    this.#sendNewBtn = document.createElement('button');
    this.#sendNewBtn.type = 'button';
    this.#sendNewBtn.className = 'bv-btn bv-btn-sm bv-btn-primary';
    this.#sendNewBtn.textContent = 'Side Chat';
    this.#sendNewBtn.setAttribute('data-testid', 'bv-popover-send-new');
    this.#sendNewBtn.addEventListener('click', () => this.submitQuestion('new'));

    sendRow.append(this.#addCommentBtn, this.#sendCurrentBtn, this.#sendNewBtn);
    this.#askRow.append(this.#questionInput, sendRow);
    this.#root.append(actionRow, this.#askRow);

    document.body.appendChild(this.#root);
    this.bindGlobalEvents();
  }

  private openInputRow(mode: 'comment' | 'ask'): void {
    this.#askRow.classList.remove('is-hidden');
    if (mode === 'comment') {
      this.#questionInput.placeholder = 'Add inline comment...';
      this.#addCommentBtn.classList.remove('is-hidden');
      this.#sendCurrentBtn.classList.add('is-hidden');
      this.#sendNewBtn.classList.add('is-hidden');
    } else {
      this.#questionInput.placeholder = 'Ask a side question...';
      this.#addCommentBtn.classList.add('is-hidden');
      this.#sendCurrentBtn.classList.remove('is-hidden');
      this.#sendNewBtn.classList.remove('is-hidden');
    }
    this.#questionInput.focus();
  }

  /**
   * Hide the floating popover and optionally clear the active text selection.
   */
  close(clearSelection = false): void {
    this.#root.classList.add('is-hidden');
    this.#askRow.classList.add('is-hidden');
    this.#activeText = '';
    this.#activeLabel = undefined;
    if (clearSelection) {
      window.getSelection()?.removeAllRanges();
    }
  }

  private submitQuestion(target: 'current' | 'new'): void {
    const question = this.#questionInput.value.trim();
    const text = this.#activeText;
    const label = this.#activeLabel;
    if (!text || !question) {
      return;
    }
    this.close(true);
    void this.#callbacks.onAsk(text, question, target, label);
  }

  private submitInlineComment(): void {
    const comment = this.#questionInput.value.trim();
    const text = this.#activeText;
    const label = this.#activeLabel;
    if (!text) {
      return;
    }
    this.close(true);
    if (this.#callbacks.onAddComment) {
      void this.#callbacks.onAddComment(text, comment, label);
    } else {
      void this.#callbacks.onQuote(text, label);
    }
  }

  private positionNearRect(rect: DOMRect): void {
    this.#root.classList.remove('is-hidden');
    const margin = 8;
    const maxWidth = Math.max(200, window.innerWidth - margin * 2);
    this.#root.style.maxWidth = `${maxWidth}px`;

    const popRect = this.#root.getBoundingClientRect();
    const rawLeft = rect.left + window.scrollX;
    const maxLeft = Math.max(margin, window.innerWidth - popRect.width - margin);
    const left = Math.min(Math.max(margin, rawLeft), maxLeft);

    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow >= popRect.height + 12
        ? rect.bottom + window.scrollY + 6
        : Math.max(margin, rect.top + window.scrollY - popRect.height - 6);

    this.#root.style.left = `${left}px`;
    this.#root.style.top = `${top}px`;
  }

  private resolveIssueLabel(anchorNode: Node | null): string | undefined {
    if (!anchorNode) {
      return undefined;
    }
    const anchorEl =
      anchorNode.nodeType === Node.ELEMENT_NODE
        ? (anchorNode as HTMLElement)
        : anchorNode.parentElement;
    const directId = anchorEl?.closest<HTMLElement>('[data-issue-id]')?.getAttribute('data-issue-id');
    if (directId) {
      return directId;
    }
    if (anchorEl?.closest('#inspector-body')) {
      const headerId = document
        .querySelector<HTMLElement>('#inspector-body [data-issue-id]')
        ?.getAttribute('data-issue-id');
      if (headerId) {
        return headerId;
      }
    }
    return undefined;
  }

  private bindGlobalEvents(): void {
    const handleSelectionCheck = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target && (this.#root.contains(target) || target.closest('.bv-dag-scroll'))) {
        return;
      }
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'BUTTON')
      ) {
        return;
      }
      const selection = window.getSelection();
      const selectedText = selection?.toString().trim() ?? '';
      if (selectedText.length < 3 || !selection || selection.rangeCount === 0) {
        return;
      }
      const layout = document.querySelector('.bv-layout');
      const anchorNode = selection.anchorNode;
      if (layout && anchorNode && !layout.contains(anchorNode)) {
        return;
      }
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      this.#activeText = selectedText;
      this.#activeLabel = this.resolveIssueLabel(anchorNode);
      this.#askRow.classList.add('is-hidden');
      this.#questionInput.value = '';
      this.positionNearRect(rect);
    };

    document.addEventListener('mouseup', handleSelectionCheck);
    document.addEventListener('keyup', handleSelectionCheck);
    document.addEventListener('mousedown', (event) => {
      const target = event.target as Node | null;
      if (target && this.#root.contains(target)) {
        return;
      }
      if (!this.#root.classList.contains('is-hidden')) {
        this.close(false);
      }
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !this.#root.classList.contains('is-hidden')) {
        this.close(false);
      }
    });
  }
}
