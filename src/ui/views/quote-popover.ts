// @scry.entry
// id: src.ui-quote-popover~94d00df9
// kind: code
// summary: >-
//   Render a floating popover for highlighted text and UI elements to quote into chat or ask a side question.
//   Also: ui, quote-popover, selection, highlight, side-question, chat-pill
// status: active
// weight: 0.9
// tags: ["topic:ui", "ui", "scope:src", "src", "quote-popover", "typescript"]
// rationale: >-
//   Lets users highlight text or click a UI element to attach a quote pill or ask a side question like in regular chat.
// applies: quoting highlighted text, asking side questions, attaching element context
// seeded_questions:
//   - "How does SelectionQuotePopover attach quotes and send side questions?"
//   - "src/ui/views/quote-popover.ts SelectionQuotePopover"
// extras:
//   code_hash: 60c8ea7f2c8ca1b5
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
 * Manage a floating popover that quotes highlighted text or UI elements into chat.
 */
export class SelectionQuotePopover {
  readonly #root: HTMLDivElement;
  readonly #askRow: HTMLDivElement;
  readonly #questionInput: HTMLInputElement;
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
      this.close();
      if (text) {
        void this.#callbacks.onQuote(text, label);
      }
    });

    const askBtn = document.createElement('button');
    askBtn.type = 'button';
    askBtn.className = 'bv-btn bv-btn-sm';
    askBtn.textContent = 'Ask';
    askBtn.setAttribute('data-testid', 'bv-popover-ask');
    askBtn.addEventListener('click', () => {
      this.#askRow.classList.remove('is-hidden');
      this.#questionInput.focus();
    });

    actionRow.append(quoteBtn, askBtn);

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
        this.submitQuestion('new');
      }
    });

    const sendRow = document.createElement('div');
    sendRow.className = 'bv-popover-send-row';

    const addCommentBtn = document.createElement('button');
    addCommentBtn.type = 'button';
    addCommentBtn.className = 'bv-btn bv-btn-sm bv-btn-primary';
    addCommentBtn.textContent = 'Add Comment';
    addCommentBtn.setAttribute('data-testid', 'bv-popover-add-comment');
    addCommentBtn.addEventListener('click', () => this.submitInlineComment());

    const sendCurrentBtn = document.createElement('button');
    sendCurrentBtn.type = 'button';
    sendCurrentBtn.className = 'bv-btn bv-btn-sm';
    sendCurrentBtn.textContent = 'In Chat';
    sendCurrentBtn.setAttribute('data-testid', 'bv-popover-send-current');
    sendCurrentBtn.addEventListener('click', () => this.submitQuestion('current'));

    const sendNewBtn = document.createElement('button');
    sendNewBtn.type = 'button';
    sendNewBtn.className = 'bv-btn bv-btn-sm';
    sendNewBtn.textContent = 'Side Chat';
    sendNewBtn.setAttribute('data-testid', 'bv-popover-send-new');
    sendNewBtn.addEventListener('click', () => this.submitQuestion('new'));

    sendRow.append(addCommentBtn, sendCurrentBtn, sendNewBtn);
    this.#askRow.append(this.#questionInput, sendRow);
    this.#root.append(actionRow, this.#askRow);

    document.body.appendChild(this.#root);
    this.bindGlobalEvents();
  }

  /**
   * Open the floating popover anchored to a specific UI element.
   */
  openForElement(anchor: HTMLElement, text: string, label?: string): void {
    const clean = text.trim();
    if (!clean) {
      return;
    }
    this.#activeText = clean;
    this.#activeLabel = label;
    this.#askRow.classList.add('is-hidden');
    this.#questionInput.value = '';
    this.positionNearRect(anchor.getBoundingClientRect());
  }

  /**
   * Hide the floating popover.
   */
  close(): void {
    this.#root.classList.add('is-hidden');
    this.#askRow.classList.add('is-hidden');
    this.#activeText = '';
    this.#activeLabel = undefined;
  }

  private submitQuestion(target: 'current' | 'new'): void {
    const question = this.#questionInput.value.trim();
    const text = this.#activeText;
    const label = this.#activeLabel;
    if (!text || !question) {
      return;
    }
    this.close();
    void this.#callbacks.onAsk(text, question, target, label);
  }

  private submitInlineComment(): void {
    const comment = this.#questionInput.value.trim();
    const text = this.#activeText;
    const label = this.#activeLabel;
    if (!text) {
      return;
    }
    this.close();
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

  private bindGlobalEvents(): void {
    const handleSelectionCheck = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target && this.#root.contains(target)) {
        return;
      }
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      const selection = window.getSelection();
      const selectedText = selection?.toString().trim() ?? '';
      if (!selectedText || !selection || selection.rangeCount === 0) {
        return;
      }
      const layout = document.querySelector('.bv-layout');
      const anchorNode = selection.anchorNode;
      if (layout && anchorNode && !layout.contains(anchorNode)) {
        return;
      }
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      this.#activeText = selectedText;
      this.#activeLabel = undefined;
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
      if (target instanceof HTMLElement && target.closest('[data-testid^="quote-element-"]')) {
        return;
      }
      if (!this.#root.classList.contains('is-hidden')) {
        this.close();
      }
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !this.#root.classList.contains('is-hidden')) {
        this.close();
      }
    });
  }
}
