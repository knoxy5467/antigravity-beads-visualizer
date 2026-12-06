import { expect, test } from '@playwright/test';

test.describe('Beads Visualizer 4-Tab Prototype', () => {
  test('renders Epic Tree, filters, expands/collapses, and inspects six-key notes', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByTestId('bv-title')).toContainText('Beads Visualizer');
    await expect(page.getByTestId('bv-env-banner')).toContainText('Synthetic Test Environment');
    await expect(page.getByTestId('bv-workspace-badge')).toContainText('/synthetic/workspace/beads-demo');

    const metaNode = page.getByTestId('tree-node-bv-meta-demo');
    const subNode = page.getByTestId('tree-node-bv-sub-tree');
    const leafNode = page.getByTestId('tree-node-bv-task-gate-check');
    await expect(metaNode).toBeVisible();
    await expect(metaNode).toContainText('L0');
    await expect(subNode).toBeVisible();
    await expect(subNode).toContainText('L1');
    await expect(leafNode).toBeVisible();
    await expect(leafNode).toContainText('L2');

    await page.getByTestId('tree-toggle-bv-sub-tree').click();
    await expect(page.getByTestId('tree-node-bv-task-tree-ui')).toBeHidden();
    await page.getByTestId('tree-toggle-bv-sub-tree').click();
    await expect(page.getByTestId('tree-node-bv-task-tree-ui')).toBeVisible();

    await page.getByTestId('bv-search-input').fill('inspector');
    await expect(page.getByTestId('tree-node-bv-task-inspector')).toBeVisible();
    await expect(page.getByTestId('tree-node-bv-task-ready-polish')).toBeHidden();
    await page.getByTestId('bv-search-input').fill('');

    await expect(page.getByTestId('tree-status-open')).toBeChecked();
    await expect(page.getByTestId('tree-status-in_progress')).toBeChecked();
    await expect(page.getByTestId('tree-status-blocked')).toBeChecked();
    await expect(page.getByTestId('tree-status-closed')).toBeChecked();

    await page.getByTestId('tree-status-closed').uncheck();
    await page.getByTestId('tree-status-blocked').uncheck();
    await expect(page.getByTestId('tree-node-bv-task-inspector')).toBeVisible();
    await expect(page.getByTestId('tree-node-bv-task-ready-polish')).toBeVisible();
    await expect(page.getByTestId('tree-node-bv-task-tree-ui')).toBeHidden();
    await expect(page.getByTestId('tree-node-bv-gate-resolved-demo')).toBeHidden();

    await page.getByTestId('tree-status-open').uncheck();
    await page.getByTestId('tree-status-in_progress').uncheck();
    await expect(page.locator('#view-tree .bv-empty-state')).toBeVisible();

    await page.getByTestId('tree-status-open').check();
    await page.getByTestId('tree-status-in_progress').check();
    await page.getByTestId('tree-status-blocked').check();
    await page.getByTestId('tree-status-closed').check();

    await leafNode.click();
    const inspector = page.getByTestId('bv-inspector');
    await expect(inspector).toContainText('bv-task-gate-check');
    await expect(inspector).toContainText('Blocked until inspector panel renders six-key notes.');
    await expect(page.getByTestId('inspector-notes-grid')).toContainText('Waiting on bv-task-inspector.');
    await expect(page.getByTestId('inspector-spec-link')).toContainText('docs/specs/sample-view.md');

    await page.getByTestId('inspector-dep-link-bv-task-inspector').click();
    await expect(inspector).toContainText('bv-task-inspector');

    await page.getByTestId('bv-message-agent-btn').click();
    await expect(page.getByTestId('bv-action-status')).toContainText('Prepared message');

    await page.getByTestId('bv-new-conv-btn').click();
    await expect(page.getByTestId('bv-action-status')).toContainText('new conversation');

    await page.screenshot({ path: 'test-results/pr-media/synthetic-tree.png', fullPage: true });
  });

  test('renders Dependency DAG with edge filters, zoom controls, and node highlight', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('tab-dag').click();

    const dagSvg = page.getByTestId('bv-dag-svg');
    await expect(dagSvg).toBeVisible();
    await expect(page.getByTestId('dag-node-bv-task-gate-check')).toBeVisible();
    await expect(page.getByTestId('dag-edge-blocks')).toHaveCount(1);

    await page.getByTestId('dag-filter-blocks').uncheck();
    await expect(page.getByTestId('dag-edge-blocks')).toHaveCount(0);
    await page.getByTestId('dag-filter-blocks').check();
    await expect(page.getByTestId('dag-edge-blocks')).toHaveCount(1);

    await page.getByTestId('dag-zoom-in').click();
    await expect(page.getByTestId('dag-zoom-label')).toContainText('115%');
    await page.getByTestId('dag-zoom-reset').click();
    await expect(page.getByTestId('dag-zoom-label')).toContainText('100%');

    await page.getByTestId('dag-zoom-fit').click();
    await page.getByTestId('dag-node-bv-task-gate-check').click();
    await expect(page.getByTestId('bv-inspector')).toContainText('bv-task-gate-check');
    await expect(page.getByTestId('dag-node-bv-task-inspector')).toHaveClass(/is-neighbor/);

    await expect(page.getByTestId('dag-scope-select')).toHaveValue('all');
    await page.getByTestId('dag-scope-select').selectOption('bv-sub-tree');
    await expect(page.getByTestId('dag-node-bv-sub-tree')).toBeVisible();
    await expect(page.getByTestId('dag-node-bv-task-inspector')).toBeVisible();
    await expect(page.getByTestId('dag-node-bv-sub-gates')).toHaveCount(0);
    await expect(page.getByTestId('dag-node-bv-task-gate-check')).toHaveCount(0);

    await page.getByTestId('dag-scope-select').selectOption('bv-sub-gates');
    await expect(page.getByTestId('dag-node-bv-task-gate-check')).toBeVisible();
    await expect(page.getByTestId('dag-node-bv-task-inspector')).toHaveCount(0);

    await page.getByTestId('dag-include-external').check();
    await expect(page.getByTestId('dag-node-bv-task-inspector')).toBeVisible();

    await page.getByTestId('dag-scope-select').selectOption('all');
    await expect(page.getByTestId('dag-node-bv-sub-tree')).toBeVisible();
    await expect(page.getByTestId('dag-node-bv-sub-gates')).toBeVisible();

    await page.screenshot({ path: 'test-results/pr-media/synthetic-dag.png', fullPage: true });
  });

  test('renders Workflow Board with 4 lanes and group-by selector', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('tab-board').click();

    await expect(page.getByTestId('lane-ready')).toContainText('bv-task-ready-polish');
    await expect(page.getByTestId('lane-in_progress')).toContainText('bv-task-inspector');
    await expect(page.getByTestId('lane-blocked')).toContainText('bv-task-gate-check');
    await expect(page.getByTestId('lane-closed')).toContainText('bv-task-tree-ui');

    await page.getByTestId('board-group-select').selectOption('assignee');
    await expect(page.getByTestId('lane-ready')).toContainText('agent-gamma');

    await page.getByTestId('board-group-select').selectOption('epic');
    await expect(page.getByTestId('lane-blocked')).toContainText('bv-sub-gates');

    await page.getByTestId('board-group-select').selectOption('all');
    await page.getByTestId('board-search-input').fill('inspector');
    await expect(page.getByTestId('board-card-bv-task-inspector')).toBeVisible();
    await expect(page.getByTestId('board-card-bv-task-ready-polish')).toHaveCount(0);
    await page.getByTestId('board-search-input').fill('');

    await page.getByTestId('board-epic-filter').selectOption('bv-sub-gates');
    await expect(page.getByTestId('board-card-bv-task-gate-check')).toBeVisible();
    await expect(page.getByTestId('board-card-bv-gate-resolved-demo')).toBeVisible();
    await expect(page.getByTestId('board-card-bv-task-ready-polish')).toHaveCount(0);
    await page.getByTestId('board-epic-filter').selectOption('all');

    await page.getByTestId('board-priority-filter').selectOption('0');
    await expect(page.getByTestId('board-card-bv-task-gate-check')).toBeVisible();
    await expect(page.getByTestId('board-card-bv-task-ready-polish')).toHaveCount(0);
    await page.getByTestId('board-priority-filter').selectOption('all');

    await page.getByTestId('board-assignee-filter').selectOption('agent-gamma');
    await expect(page.getByTestId('board-card-bv-task-ready-polish')).toBeVisible();
    await expect(page.getByTestId('board-card-bv-task-inspector')).toHaveCount(0);
    await page.getByTestId('board-assignee-filter').selectOption('all');

    await page.getByTestId('board-lane-closed').uncheck();
    await page.getByTestId('board-lane-blocked').uncheck();
    await expect(page.getByTestId('lane-ready')).toBeVisible();
    await expect(page.getByTestId('lane-in_progress')).toBeVisible();
    await expect(page.getByTestId('lane-closed')).toHaveCount(0);
    await expect(page.getByTestId('lane-blocked')).toHaveCount(0);
    await page.getByTestId('board-lane-closed').check();
    await page.getByTestId('board-lane-blocked').check();

    await page.screenshot({ path: 'test-results/pr-media/synthetic-board.png', fullPage: true });
  });

  test('renders Gates & Approvals tab with blocker chips and gate actions', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('tab-gates').click();

    const gateCard = page.getByTestId('gate-card-bv-task-gate-check');
    await expect(gateCard).toBeVisible();
    await expect(gateCard).toContainText('bv-task-inspector');
    await expect(page.getByTestId('gate-card-bv-gate-resolved-demo')).toContainText('closed');

    await page.getByTestId('gate-decision-bv-task-gate-check').click();
    await expect(page.getByTestId('bv-action-status')).toContainText('bv-task-gate-check');

    await page.getByTestId('auto-poll-toggle').uncheck();
    await page.getByTestId('refresh-btn').click();
    await expect(page.getByTestId('bv-workspace-badge')).toContainText('/synthetic/workspace/beads-demo');

    await page.screenshot({ path: 'test-results/pr-media/synthetic-gates.png', fullPage: true });
  });

  test('displays actionable snapshot errors and clears them after a successful refresh', async ({ page }) => {
    let failOnce = true;
    await page.route('**/api/snapshot*', async (route) => {
      if (failOnce) {
        failOnce = false;
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Dolt server is not reachable at 127.0.0.1:3307. Start it with "bd dolt start" and click Refresh.',
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto('/');

    await expect(page.getByTestId('bv-action-status')).toContainText('Dolt server is not reachable at 127.0.0.1:3307');
    await expect(page.getByTestId('bv-load-error')).toContainText('Dolt server is not reachable at 127.0.0.1:3307');

    await page.getByTestId('refresh-btn').click();
    await expect(page.getByTestId('tree-node-bv-meta-demo')).toBeVisible();
    await expect(page.getByTestId('bv-action-status')).toHaveText('');
  });

  test('clears stale views and inspector across tabs when switching to a failing workspace and ignores late responses', async ({
    page,
  }) => {
    const wsOk = '/synthetic/workspace/beads-demo';
    const wsBroken = '/synthetic/workspace/schema-old';
    const wsSlow = '/synthetic/workspace/slow-demo';
    let releaseSlow!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });

    await page.route('**/api/workspaces', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ workspaces: [wsOk, wsBroken, wsSlow] }),
      });
    });

    await page.route('**/api/snapshot*', async (route) => {
      const url = new URL(route.request().url());
      const ws = url.searchParams.get('workspace');
      if (ws === wsBroken) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Beads database schema is out of date for this workspace.',
          }),
        });
        return;
      }
      if (ws === wsSlow) {
        await slowGate;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            testEnv: 'synthetic',
            workspace: wsSlow,
            issues: [{ id: 'bv-stale-late', title: 'Late Stale Issue', status: 'open', priority: 1 }],
            blocked: [],
            stats: {
              total_issues: 1,
              open_issues: 1,
              in_progress_issues: 0,
              blocked_issues: 0,
              closed_issues: 0,
              ready_issues: 1,
            },
            etag: 'slow-etag',
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto('/');
    await page.getByTestId('auto-poll-toggle').uncheck();
    await expect(page.getByTestId('tree-node-bv-meta-demo')).toBeVisible();

    // Populate inspector and DAG panel from the working workspace.
    await page.getByTestId('tree-node-bv-task-gate-check').click();
    await expect(page.getByTestId('bv-inspector')).toContainText('bv-task-gate-check');
    await page.getByTestId('tab-dag').click();
    await expect(page.getByTestId('bv-dag-svg')).toBeVisible();
    await page.getByTestId('tab-tree').click();

    // Switch to failing workspace: inspector must reset and every tab must show the error, never stale data.
    await page.getByTestId('bv-workspace-select').selectOption(wsBroken);
    await expect(page.getByTestId('bv-load-error')).toContainText('schema is out of date');
    await expect(page.getByTestId('bv-inspector')).toContainText('Select an epic or task to inspect details.');

    await page.getByTestId('tab-dag').click();
    await expect(page.getByTestId('bv-dag-svg')).toHaveCount(0);
    await expect(page.locator('#view-dag [data-testid="bv-load-error"]')).toContainText('schema is out of date');

    // Switch to slow workspace, then immediately back to working workspace; late slow response must not clobber.
    await page.getByTestId('tab-tree').click();
    await page.getByTestId('bv-workspace-select').selectOption(wsSlow);
    await page.getByTestId('bv-workspace-select').selectOption(wsOk);
    await expect(page.getByTestId('tree-node-bv-meta-demo')).toBeVisible();
    await expect(page.getByTestId('bv-workspace-badge')).toContainText(wsOk);

    releaseSlow();
    await page.waitForTimeout(300);
    await expect(page.getByTestId('bv-workspace-badge')).toContainText(wsOk);
    await expect(page.getByTestId('tree-node-bv-meta-demo')).toBeVisible();
  });

  test('does not overlap auto-poll snapshot requests while a slow request is in flight', async ({ page }) => {
    let inFlight = 0;
    let maxConcurrent = 0;
    let totalRequests = 0;

    await page.route('**/api/snapshot*', async (route) => {
      totalRequests += 1;
      inFlight += 1;
      if (inFlight > maxConcurrent) maxConcurrent = inFlight;
      if (totalRequests >= 2) {
        await new Promise((resolve) => setTimeout(resolve, 6500));
      }
      inFlight -= 1;
      await route.continue();
    });

    await page.goto('/');
    await expect(page.getByTestId('tree-node-bv-meta-demo')).toBeVisible();

    // Wait long enough for the first auto-poll (5s) and overlap window (6.5s).
    await page.waitForTimeout(12500);
    expect(totalRequests).toBeGreaterThanOrEqual(2);
    expect(maxConcurrent).toBe(1);
  });

  test('ignores late issue comment responses after workspace switch without page errors', async ({ page }) => {
    const wsOk = '/synthetic/workspace/beads-demo';
    const wsBroken = '/synthetic/workspace/schema-old';
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    let releaseComments!: () => void;
    const commentsGate = new Promise<void>((resolve) => {
      releaseComments = resolve;
    });

    await page.route('**/api/workspaces', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ workspaces: [wsOk, wsBroken] }),
      });
    });

    await page.route('**/api/snapshot*', async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('workspace') === wsBroken) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Beads database schema is out of date for this workspace.' }),
        });
        return;
      }
      await route.continue();
    });

    await page.route('**/api/issue*', async (route) => {
      await commentsGate;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'bv-task-gate-check', comments: [{ author: 'tester', text: 'Late comment' }] }),
      });
    });

    await page.goto('/');
    await page.getByTestId('auto-poll-toggle').uncheck();
    await expect(page.getByTestId('tree-node-bv-task-gate-check')).toBeVisible();

    await page.getByTestId('tree-node-bv-task-gate-check').click();
    await page.getByTestId('bv-workspace-select').selectOption(wsBroken);
    await expect(page.getByTestId('bv-load-error')).toContainText('schema is out of date');

    releaseComments();
    await page.waitForTimeout(300);

    expect(pageErrors).toEqual([]);
    await expect(page.getByTestId('bv-inspector')).toContainText('Select an epic or task to inspect details.');
  });

  test('clears transient snapshot poll error when the next unchanged poll succeeds', async ({ page }) => {
    let callCount = 0;
    await page.route('**/api/snapshot*', async (route) => {
      callCount += 1;
      if (callCount === 2) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Transient Dolt timeout.' }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto('/');
    await expect(page.getByTestId('tree-node-bv-meta-demo')).toBeVisible();

    await expect(page.getByTestId('bv-action-status')).toContainText('Transient Dolt timeout.', { timeout: 8000 });
    await expect(page.getByTestId('bv-action-status')).toHaveText('', { timeout: 8000 });
  });

  test('renders sidecar monitor, managed agents, and dispatches resolve and spawn controls', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('auto-poll-toggle').uncheck();
    await page.getByTestId('tab-gates').click();

    await expect(page.getByTestId('bv-sidecar-status')).toContainText('running');
    await expect(page.getByTestId('bv-sidecar-status')).toContainText('3307');
    await expect(page.getByTestId('bv-sidecar-agents')).toContainText('agent-syn-1');
    await expect(page.getByTestId('bv-sidecar-agents')).toContainText('agent-syn-2');

    await page.getByTestId('gate-resolve-bv-task-gate-check').click();
    await expect(page.getByTestId('bv-action-status')).toContainText('bv-task-gate-check');

    await page.getByTestId('sidecar-spawn-bead').fill('bv-task-inspector');
    await page.getByTestId('sidecar-spawn-btn').click();
    await expect(page.getByTestId('bv-action-status')).toContainText('bv-task-inspector');

    await page.screenshot({ path: 'test-results/pr-media/synthetic-sidecar-gates.png', fullPage: true });
  });

  test('displays monitored gates, hook events, workflow dispatches, and drives an epic', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('auto-poll-toggle').uncheck();
    await page.getByTestId('tab-gates').click();

    await expect(page.getByTestId('bv-monitored-gates')).toContainText('bv-task-gate-check');
    await expect(page.getByTestId('bv-hook-events')).toContainText('pre-push');
    await expect(page.getByTestId('bv-workflow-runs')).toContainText('bv-meta-demo');

    await page.getByTestId('sidecar-spawn-bead').fill('bv-meta-demo');
    await page.getByTestId('sidecar-drive-epic-btn').click();
    await expect(page.getByTestId('bv-action-status')).toContainText('bv-meta-demo');

    await page.screenshot({ path: 'test-results/pr-media/synthetic-sidecar-workflows.png', fullPage: true });
  });

  test('renders cleanly in a narrow 380px sidebar viewport without horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 380, height: 900 });
    await page.goto('/');
    await page.getByTestId('auto-poll-toggle').uncheck();

    // Tree tab: inspector stacks below tree and no horizontal overflow
    await page.getByTestId('tab-tree').click();
    const treeOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(treeOverflow).toBe(false);

    const treeBox = await page.getByTestId('bv-epic-tree').boundingBox();
    const inspectorBox = await page.getByTestId('bv-inspector').boundingBox();
    expect(treeBox).not.toBeNull();
    expect(inspectorBox).not.toBeNull();
    expect(inspectorBox!.y).toBeGreaterThanOrEqual(treeBox!.y);
    await page.screenshot({ path: 'test-results/pr-media/synthetic-sidebar-tree.png', fullPage: true });

    // DAG tab: no horizontal page overflow
    await page.getByTestId('tab-dag').click();
    const dagOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(dagOverflow).toBe(false);

    // Board tab: 4 lanes stack vertically
    await page.getByTestId('tab-board').click();
    const boardOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(boardOverflow).toBe(false);
    const readyBox = await page.getByTestId('lane-ready').boundingBox();
    const inProgBox = await page.getByTestId('lane-in_progress').boundingBox();
    expect(readyBox).not.toBeNull();
    expect(inProgBox).not.toBeNull();
    expect(inProgBox!.y).toBeGreaterThanOrEqual(readyBox!.y + readyBox!.height - 2);
    await page.screenshot({ path: 'test-results/pr-media/synthetic-sidebar-board.png', fullPage: true });

    // Gates tab: spawn controls fit inside 380px width
    await page.getByTestId('tab-gates').click();
    const gatesOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(gatesOverflow).toBe(false);
    for (const id of [
      'sidecar-spawn-bead',
      'sidecar-spawn-runtime',
      'sidecar-spawn-prompt',
      'sidecar-spawn-btn',
      'sidecar-drive-epic-btn',
    ]) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x + box!.width).toBeLessThanOrEqual(380);
    }
    await page.screenshot({ path: 'test-results/pr-media/synthetic-sidebar-gates.png', fullPage: true });
  });

  test('highlights text to quote, comment, or ask a side question via mini modal without scattered quote buttons', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('auto-poll-toggle').uncheck();
    await expect(page.locator('[data-testid="bv-quote-btn"]')).toHaveCount(0);
    await expect(page.locator('[data-testid^="quote-element-"]')).toHaveCount(0);

    await page.getByTestId('tree-node-bv-task-gate-check').click();
    await expect(page.getByTestId('bv-inspector')).toContainText('bv-task-gate-check');

    const selectInspectorText = async (needle: string) => {
      await page.evaluate((targetText) => {
        const container = document.getElementById('inspector-body');
        if (!container) throw new Error('Missing inspector-body');
        const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
        let targetNode: Text | null = null;
        while (walker.nextNode()) {
          const node = walker.currentNode as Text;
          if (node.textContent && node.textContent.includes(targetText)) {
            targetNode = node;
            break;
          }
        }
        if (!targetNode) throw new Error(`Target text node not found: ${targetText}`);
        const range = document.createRange();
        range.setStart(targetNode, 0);
        range.setEnd(targetNode, targetNode.textContent!.length);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        container.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      }, needle);
    };

    await selectInspectorText('Blocked until inspector panel');
    const popover = page.getByTestId('bv-selection-popover');
    await expect(popover).toBeVisible();
    await expect(page.getByTestId('bv-popover-quote')).toBeVisible();
    await expect(page.getByTestId('bv-popover-comment')).toBeVisible();
    await expect(page.getByTestId('bv-popover-ask')).toBeVisible();

    await page.getByTestId('bv-popover-quote').click();
    await expect(page.getByTestId('bv-quote-bar')).toBeVisible();
    await expect(page.getByTestId('bv-quote-preview')).toContainText('Blocked until inspector');
    await page.getByTestId('bv-quote-clear-btn').click();
    await expect(page.getByTestId('bv-quote-bar')).toBeHidden();

    // Ask a side question via highlight mini modal
    await selectInspectorText('Blocked until inspector panel');
    await page.getByTestId('bv-popover-ask').click();
    await page.getByTestId('bv-popover-question-input').fill('Why is this blocked?');
    await page.getByTestId('bv-popover-send-new').click();
    await expect(page.getByTestId('bv-action-status')).toContainText('new conversation');
    await expect(page.getByTestId('bv-action-status')).toContainText('Why is this blocked?');
    await expect(page.getByTestId('bv-quote-bar')).toBeHidden();
  });

  test('renders autonomous control plane state, epic budgets, and pause/takeover controls in narrow sidebar', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 380, height: 900 });
    await page.goto('/');

    await page.getByTestId('tab-gates').click();
    const panel = page.getByTestId('bv-autonomous-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('bv-task-inspector');
    await expect(panel).toContainText('RUNNING_WORKER');
    await expect(panel).toContainText('bv-task-gate-check');
    await expect(panel).toContainText('AWAITING_CI');
    await expect(panel).toContainText('$1.25 / $5.00');
    await expect(panel).toContainText('gate-run-syn-1');

    const opencodeOption = page.locator('#sidecar-spawn-runtime option[value="opencode"]');
    await expect(opencodeOption).toHaveCount(1);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);

    await page.screenshot({ path: 'test-results/pr-media/synthetic-sidebar-autonomous-380.png', fullPage: false });

    await page.getByTestId('bv-pause-epic-bv-meta-demo').click();
    await expect(page.getByTestId('bv-action-status')).toContainText('bv-meta-demo');

    await page.getByTestId('bv-takeover-bead-bv-task-inspector').click();
    await expect(page.getByTestId('bv-action-status')).toContainText('bv-task-inspector');
  });

  test('filters DAG view with shared search, status, and priority controls', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('tab-dag').click();

    await expect(page.locator('#tree-toolbar')).toBeVisible();
    await expect(page.getByTestId('dag-match-count')).toContainText('8 / 8');

    await page.getByTestId('bv-search-input').fill('Inspector');
    await expect(page.getByTestId('dag-node-bv-task-inspector')).toBeVisible();
    await expect(page.getByTestId('dag-node-bv-task-ready-polish')).toHaveCount(0);
    await expect(page.getByTestId('dag-match-count')).toContainText('1 / 8');

    await page.screenshot({ path: 'test-results/pr-media/synthetic-dag-filtered.png', fullPage: false });

    await page.getByTestId('bv-search-input').fill('');
    await page.getByTestId('tree-status-closed').uncheck();
    await expect(page.getByTestId('dag-node-bv-gate-resolved-demo')).toHaveCount(0);
    await page.getByTestId('bv-priority-filter').selectOption('0');
    await expect(page.getByTestId('dag-node-bv-task-gate-check')).toBeVisible();
  });

  test('stacks multiple inline quote comments from highlighted text and clears after send', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('auto-poll-toggle').uncheck();
    await page.getByTestId('tree-node-bv-task-gate-check').click();

    const commentSelection = async (needle: string, commentText: string) => {
      await page.evaluate((targetText) => {
        const container = document.getElementById('inspector-body');
        if (!container) throw new Error('Missing inspector-body');
        const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
        let targetNode: Text | null = null;
        while (walker.nextNode()) {
          const node = walker.currentNode as Text;
          if (node.textContent && node.textContent.includes(targetText)) {
            targetNode = node;
            break;
          }
        }
        if (!targetNode) throw new Error(`Target text node not found: ${targetText}`);
        const range = document.createRange();
        range.setStart(targetNode, 0);
        range.setEnd(targetNode, targetNode.textContent!.length);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        container.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      }, needle);
      await page.getByTestId('bv-popover-comment').click();
      await page.getByTestId('bv-popover-question-input').fill(commentText);
      await page.getByTestId('bv-popover-add-comment').click();
    };

    await commentSelection('Wait for synthetic CI checks', 'Check CI run.');
    await commentSelection('Blocked until inspector panel', 'Verify six-key grid.');

    const quoteList = page.getByTestId('bv-quote-list');
    await expect(quoteList).toContainText('Wait for synthetic CI checks');
    await expect(quoteList).toContainText('Blocked until inspector panel');
    await expect(page.getByTestId('bv-quote-preview')).toContainText('Check CI run.');
    await expect(page.getByTestId('bv-quote-preview')).toContainText('Verify six-key grid.');

    await page.getByTestId('bv-quote-remove-0').click();
    await expect(quoteList).not.toContainText('Wait for synthetic CI checks');
    await expect(quoteList).toContainText('Blocked until inspector panel');

    await page.getByTestId('bv-quote-send-all').click();
    await expect(page.getByTestId('bv-action-status')).toContainText('Verify six-key grid.');
    await expect(page.getByTestId('bv-quote-bar')).toBeHidden();
  });

  test('filters and monitors Gates tab with live watch controls in 380px sidebar', async ({ page }) => {
    await page.setViewportSize({ width: 380, height: 900 });
    await page.goto('/');

    await page.getByTestId('tab-gates').click();
    await expect(page.locator('#tree-toolbar')).toBeVisible();
    await expect(page.getByTestId('bv-gate-watch-bar')).toContainText('Watching');
    await expect(page.getByTestId('bv-gate-watch-bar')).toContainText('10s');
    await expect(page.getByTestId('gate-card-bv-task-gate-check')).toContainText('run-9901');
    await expect(page.getByTestId('gate-card-bv-gate-resolved-demo')).toBeVisible();

    await page.getByTestId('gates-type-filter').selectOption('gh:run');
    await expect(page.getByTestId('gate-card-bv-task-gate-check')).toBeVisible();
    await expect(page.getByTestId('gate-card-bv-gate-resolved-demo')).toHaveCount(0);

    await page.getByTestId('gates-type-filter').selectOption('all');
    await page.getByTestId('gates-monitor-filter').selectOption('resolved');
    await expect(page.getByTestId('gate-card-bv-gate-resolved-demo')).toBeVisible();
    await expect(page.getByTestId('gate-card-bv-task-gate-check')).toHaveCount(0);
    await page.getByTestId('gates-monitor-filter').selectOption('all');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);

    await page.screenshot({ path: 'test-results/pr-media/synthetic-gates-watch-380.png', fullPage: false });

    await page.getByTestId('bv-gate-check-now-btn').click();
    await expect(page.getByTestId('bv-action-status')).toContainText('gate check');
    await page.getByTestId('bv-gate-watch-toggle-btn').click();
    await expect(page.getByTestId('bv-action-status')).toContainText('watch');
  });

  test('pans the Dependency DAG canvas by pointer drag and resets camera position', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('tab-dag').click();

    const viewport = page.getByTestId('bv-dag-viewport');
    const camera = page.getByTestId('bv-dag-camera');
    await expect(viewport).toBeVisible();
    await expect(camera).toHaveAttribute('transform', 'translate(0, 0) scale(1)');

    const box = await viewport.boundingBox();
    expect(box).toBeTruthy();
    const startX = box!.x + box!.width / 2;
    const startY = box!.y + box!.height / 2;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 80, startY + 50, { steps: 6 });
    await page.mouse.up();

    await expect(camera).toHaveAttribute('transform', 'translate(80, 50) scale(1)');
    await expect(page.getByTestId('dag-node-bv-meta-demo')).toHaveAttribute('data-node-shape', 'hexagon');
    await expect(page.getByTestId('dag-node-bv-task-gate-check')).toHaveAttribute('data-node-shape', 'diamond');
    await expect(page.getByTestId('dag-node-bv-task-inspector')).toHaveAttribute('data-node-shape', 'rect');
    await expect(page.getByTestId('dag-node-bv-task-inspector')).toHaveClass(/is-in-progress/);
    await page.screenshot({ path: 'test-results/pr-media/synthetic-dag-pan.png', fullPage: false });

    await page.getByTestId('dag-zoom-reset').click();
    await expect(camera).toHaveAttribute('transform', 'translate(0, 0) scale(1)');

    await page.getByTestId('dag-layout-select').selectOption('radial');
    await expect(page.getByTestId('dag-node-bv-task-gate-check')).toBeAttached();
    await page.getByTestId('dag-layout-select').selectOption('hierarchical');

    await page.getByTestId('dag-zoom-fit').click();
    await page.getByTestId('dag-node-bv-task-gate-check').click();
    await expect(page.getByTestId('dag-selected-banner')).toContainText('bv-task-gate-check');
    await expect(page.getByTestId('dag-jump-inspector')).toBeVisible();
  });

  test('shows total task counts, type color coding, live workflows tab, and high-scale board controls', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 380, height: 900 });
    await page.goto('/');

    const statsBar = page.getByTestId('bv-stats-bar');
    await expect(statsBar).toBeVisible();
    await expect(statsBar).toContainText('Total: 8');

    await expect(page.getByTestId('tree-type-badge-bv-meta-demo')).toContainText('EPIC');
    await expect(page.getByTestId('tree-type-badge-bv-task-gate-check')).toContainText('GATE');
    await expect(page.getByTestId('tree-node-bv-task-inspector')).toHaveClass(/is-in-progress/);

    await page.getByTestId('bv-type-filter').selectOption('gate');
    await expect(page.getByTestId('tree-node-bv-task-gate-check')).toBeVisible();
    await expect(page.getByTestId('tree-node-bv-task-ready-polish')).toHaveCount(0);
    await page.getByTestId('bv-type-filter').selectOption('all');

    await page.getByTestId('bv-color-mode').selectOption('status');
    await expect(page.locator('.bv-layout')).toHaveAttribute('data-color-mode', 'status');

    await page.getByTestId('tab-workflows').click();
    const flowsPanel = page.getByTestId('bv-workflows-panel');
    await expect(flowsPanel).toBeVisible();
    await expect(flowsPanel).toContainText('bv-task-inspector');
    await expect(flowsPanel).toContainText('agent-syn-1');
    await expect(flowsPanel).toContainText('pre-push');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
    await page.screenshot({ path: 'test-results/pr-media/synthetic-workflows-live-380.png', fullPage: false });

    await page.getByTestId('tab-board').click();
    await expect(page.getByTestId('board-card-bv-task-inspector')).toHaveClass(/is-in-progress/);
    await page.getByTestId('board-tasks-only').check();
    await expect(page.getByTestId('board-card-bv-meta-demo')).toHaveCount(0);
    await page.getByTestId('board-tasks-only').uncheck();
  });

  test('creates a new gate from the Add Gate form in 380px sidebar', async ({ page }) => {
    await page.setViewportSize({ width: 380, height: 900 });
    await page.goto('/');
    await page.getByTestId('tab-gates').click();

    const addPanel = page.getByTestId('bv-create-gate-panel');
    await expect(addPanel).toBeVisible();
    await addPanel.locator('summary').click();

    await page.getByTestId('create-gate-type').selectOption('timer');
    await page.getByTestId('create-gate-blocks').selectOption('bv-task-inspector');
    await page.getByTestId('create-gate-title').fill('Gate: Synthetic Timeout');
    await page.getByTestId('create-gate-timeout').fill('30m');
    await page.getByTestId('create-gate-reason').fill('Wait 30m before release.');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);

    await page.screenshot({ path: 'test-results/pr-media/synthetic-add-gate-380.png', fullPage: false });

    await page.getByTestId('create-gate-submit').click();
    await expect(page.getByTestId('bv-action-status')).toContainText('bv-task-inspector');
  });

  test('hydrates live issue details and hides empty None boilerplate in Inspector', async ({ page }) => {
    let detailsFetched = false;
    await page.route('**/api/issues/bv-task-tree-ui/details**', async (route) => {
      detailsFetched = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          issue: {
            id: 'bv-task-tree-ui',
            title: 'Render recursive epic hierarchy',
            issue_type: 'task',
            status: 'closed',
            priority: 1,
            assignee: 'agent-alpha',
            description: 'Display meta-epics, sub-epics, and leaf tasks with completion bars.',
            acceptance_criteria: '',
            notes: 'Freeform handoff context from bd show.',
            close_reason: 'Merged PR #1 with synthetic tests.',
            labels: ['ui', 'tree'],
            dependencies: [{ depends_on_id: 'bv-sub-tree', type: 'parent-child' }],
            dependents: [{ depends_on_id: 'bv-task-inspector', type: 'relates-to' }],
            comments: [],
          },
        }),
      });
    });

    await page.goto('/');
    await page.getByTestId('tree-node-bv-task-tree-ui').click();
    expect(detailsFetched).toBe(true);

    const inspector = page.getByTestId('bv-inspector');
    await expect(inspector).toContainText('Freeform handoff context from bd show.');
    await expect(inspector).toContainText('Merged PR #1 with synthetic tests.');
    await expect(inspector).toContainText('ui');
    await expect(inspector).toContainText('bv-task-inspector');
    await expect(inspector).not.toContainText('Acceptance: None');
    await expect(page.getByTestId('inspector-notes-grid')).toHaveCount(0);
    await expect(inspector).not.toContainText('Comments (0)');
  });

  test('renders visual SVG DAG legend, floating canvas zoom controls, single-row 5-tab bar, and Antigravity theme tokens', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 380, height: 900 });
    await page.goto('/');

    // 1. All 5 tabs fit on a single horizontal row at 380px width.
    const tabIds = ['tab-tree', 'tab-dag', 'tab-board', 'tab-workflows', 'tab-gates'];
    const tabYs: number[] = [];
    for (const tid of tabIds) {
      const box = await page.getByTestId(tid).boundingBox();
      expect(box).not.toBeNull();
      tabYs.push(box!.y);
    }
    expect(Math.max(...tabYs) - Math.min(...tabYs)).toBeLessThanOrEqual(2);

    // 2. Host Antigravity CSS variables drive dark and light theme styles.
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--color-background-primary', '#ffffff');
      document.documentElement.style.setProperty('--color-text-primary', '#111827');
      document.documentElement.style.setProperty('--color-border-primary', '#e5e7eb');
    });
    const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bodyBg).toBe('rgb(255, 255, 255)');

    // 3. Switch to DAG: zoom controls float inside viewport (not top toolbar) and legend uses SVG shapes.
    await page.getByTestId('tab-dag').click();
    const viewport = page.getByTestId('bv-dag-viewport');
    await expect(viewport).toBeVisible();
    await expect(viewport.getByTestId('dag-zoom-in')).toBeVisible();
    await expect(viewport.getByTestId('dag-zoom-reset')).toBeVisible();
    await expect(viewport.getByTestId('dag-zoom-fit')).toBeVisible();
    await expect(page.locator('.bv-dag-toolbar').getByTestId('dag-zoom-in')).toHaveCount(0);

    const legend = viewport.getByTestId('dag-legend');
    await expect(legend).toBeVisible();
    await expect(legend).not.toContainText('Shapes:');
    expect(await legend.locator('svg').count()).toBeGreaterThanOrEqual(6);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
  });

  test('clears stale pending quotes when switching tabs or selecting a different issue', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('auto-poll-toggle').uncheck();
    await page.getByTestId('tree-node-bv-task-gate-check').click();

    await page.evaluate(() => {
      const container = document.getElementById('inspector-body');
      if (!container) throw new Error('Missing inspector-body');
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      let targetNode: Text | null = null;
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        if (node.textContent && node.textContent.includes('Blocked until inspector panel')) {
          targetNode = node;
          break;
        }
      }
      if (!targetNode) throw new Error('Target text node not found');
      const range = document.createRange();
      range.setStart(targetNode, 0);
      range.setEnd(targetNode, targetNode.textContent!.length);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      container.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });

    await page.getByTestId('bv-popover-comment').click();
    await page.getByTestId('bv-popover-question-input').fill('Initial note');
    await page.getByTestId('bv-popover-add-comment').click();
    await expect(page.getByTestId('bv-quote-bar')).toBeVisible();
    await expect(page.getByTestId('bv-quote-list')).toContainText('Blocked until inspector panel');

    // Switching tabs clears stale pending quotes.
    await page.getByTestId('tab-dag').click();
    await expect(page.getByTestId('bv-quote-bar')).toBeHidden();

    // Return to tree, quote again, then select another issue: stale quote clears.
    await page.getByTestId('tab-tree').click();
    await page.getByTestId('tree-node-bv-task-gate-check').click();
    await page.evaluate(() => {
      const container = document.getElementById('inspector-body');
      if (!container) throw new Error('Missing inspector-body');
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      let targetNode: Text | null = null;
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        if (node.textContent && node.textContent.includes('Wait for synthetic CI checks')) {
          targetNode = node;
          break;
        }
      }
      if (!targetNode) throw new Error('Target text node not found');
      const range = document.createRange();
      range.setStart(targetNode, 0);
      range.setEnd(targetNode, targetNode.textContent!.length);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      container.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await page.getByTestId('bv-popover-quote').click();
    await expect(page.getByTestId('bv-quote-bar')).toBeVisible();

    await page.getByTestId('tree-node-bv-meta-demo').click();
    await expect(page.getByTestId('bv-quote-bar')).toBeHidden();
    await expect(page.getByTestId('bv-quote-list')).not.toContainText('Wait for synthetic CI checks');
  });
});
