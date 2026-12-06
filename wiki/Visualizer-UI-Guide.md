# Visualizer UI Guide

The visualizer uses a vertical sidebar-first layout (`380x900`) for Antigravity side panes and expands to multi-column layouts on wide screens.

## Four Core Tabs

1. **Tree:** Displays nested `L0`, `L1`, and `L2` epics, status badges, search, status/priority filters, and the six-key inspector.
2. **DAG:** Renders directed `blocks` and `parent-child` edges with scope filters, edge toggles, and zoom controls.
3. **Board:** Organizes issues into four workflow lanes (`Ready`, `In Progress`, `Blocked`, `Closed`).
4. **Gates:** Shows Dolt health, managed workers, monitored gates, hook events, workflow runs, and the **Autonomous Control Plane** (`Pause`, `Resume`, `Takeover`, `Dispute`).

## Highlight-to-Quote and Side Questions

1. Highlight any text in the visualizer or click `Quote` on a tree node.
2. Click `Quote` in the floating popover to attach a quote pill to chat (`updateModelContext`).
3. Click `Ask` in the popover to type a side question and send it to the current or a new conversation (`sendMessage`).

## Synthetic Screenshots (`BEADS_TEST_ENV=synthetic`)

| Epic Tree (`380x900`) | Gates & Sidecar (`380x900`) | Autonomous Controls (`380x900`) |
| :---: | :---: | :---: |
| ![Vertical Sidebar Epic Tree](https://raw.githubusercontent.com/knoxy5467/antigravity-beads-visualizer/main/docs/assets/synthetic-sidebar-tree.png) | ![Vertical Sidebar Gates and Sidecar](https://raw.githubusercontent.com/knoxy5467/antigravity-beads-visualizer/main/docs/assets/synthetic-sidebar-gates.png) | ![Autonomous Control Plane](https://raw.githubusercontent.com/knoxy5467/antigravity-beads-visualizer/main/docs/assets/synthetic-sidebar-autonomous-380.png) |
