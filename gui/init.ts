import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import type { Range, Snapshot } from "../src/schema"
import { dashboard, periods } from "./dashboard.ts"
import { selectedAccount, usageButton } from "./selected-account.ts"

function rpcOutput<T extends object>(response: ServerResponse<T | { output: T }>): T {
  if (!response.ok || !response.json) throw new Error("Account usage request failed")
  return "output" in response.json ? response.json.output : response.json
}

export default plugin.defineWindow(ctx => {
  const Server = ctx.GetService("Server")
  const Layout = ctx.GetService("Layout")
  const Sessions = ctx.GetService("Sessions")
  const System = ctx.GetService("System")
  const Workspace = ctx.GetService("Workspace")
  const changed = ctx.CreateSignal()
  let range: Range = "week"
  let filter: string | null = null
  let snapshot: Snapshot | undefined
  let busy = false
  let offline = false
  let exporting = false
  let exportMessage = ""
  let request = 0

  async function refresh() {
    const current = ++request
    busy = true
    changed.Fire()
    try {
      const result = await Server.RpcAsync<Snapshot | { output: Snapshot }>("account-usage", "snapshot", { range })
      if (current !== request) return
      snapshot = rpcOutput(result)
      offline = false
      if (!snapshot.accounts.some(account => account.id === filter)) filter = null
    } catch {
      if (current === request) offline = true
    } finally {
      if (current === request) {
        busy = false
        changed.Fire()
      }
    }
  }

  function reloadAccounts() {
    snapshot = undefined
    task.spawn(refresh)
  }

  async function exportCsv() {
    if (exporting) return
    exporting = true
    exportMessage = ""
    changed.Fire()
    try {
      type Csv = { filename: string; csv: string }
      const result = await Server.RpcAsync<Csv | { output: Csv }>("account-usage", "export", { range })
      const { filename, csv } = rpcOutput(result)
      const saved = await Workspace.SaveDownloadAsync(filename, "\uFEFF" + csv)
      if (!saved.path) throw new Error("Save failed")
      exportMessage = `Saved ${saved.path}`
    } catch {
      exportMessage = "Could not export the CSV. Please try again."
    } finally {
      exporting = false
      changed.Fire()
    }
  }

  function open() {
    if (Sessions.Routed()) Layout.OpenPanel("overview")
    else Layout.OpenSettings("account-usage")
  }

  function render(view: View) {
    return view.Memo("account-usage", changed.Version(), () =>
      dashboard(view, {
        range, filter, snapshot, busy, offline, exporting, exportMessage,
        now: System.Now(),
        refresh,
        exportCsv,
        setRange(value) {
          const next = periods.find(period => period.id === value)
          if (!next || next.id === range) return
          range = next.id
          task.spawn(refresh)
        },
        setFilter(value) {
          filter = value || null
          changed.Fire()
        },
        openUsage: () => System.OpenExternal("https://chatgpt.com/settings/usage"),
      }),
    )
  }

  ctx.AddPanel({ id: "overview", title: "Account usage", width: 780, fallback: true, render })
  ctx.AddSettingsPage({
    id: "account-usage", title: "Account usage",
    entries: [{ id: "overview", title: "OpenAI account usage", keywords: "codex chatgpt tokens quota limits accounts" }],
    render,
  })
  ctx.AddCommand({
    id: "open", title: "Open account usage", keywords: "openai codex chatgpt tokens quota",
    slash: { name: "account-usage" }, run: open,
  })
  ctx.AddSlot({
    id: "usage", at: "sidebar.footer",
    render: view => view.Memo("usage-button", changed.Version(), () => {
      const button = usageButton(selectedAccount(snapshot?.accounts ?? []), System.Now(), offline)
      return ui.button({ text: button.label, help: button.title, w: "full", variant: "ghost", onPress: view.Handler(open) })
    }),
  })

  Server.OnEvent("credential.switched").Connect(reloadAccounts)
  Server.OnEvent("credential.updated").Connect(reloadAccounts)
  Server.Connected.Connect(connected => {
    if (connected) reloadAccounts()
  })
  setInterval(() => { if (!busy) task.spawn(refresh) }, 60_000)
  task.spawn(refresh)
})
