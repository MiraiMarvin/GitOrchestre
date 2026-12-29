import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";

type Reviewer = { __typename: "Team"; id: string; name: string } | { __typename: "User"; id: string; login: string };

type PullRequest = {
  additions: number;
  author: { login: string } | null;
  baseRefName: string;
  bodyText: string;
  commits: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] };
  deletions: number;
  headRefName: string;
  id: string;
  isDraft: boolean;
  mergeable: "CONFLICTING" | "MERGEABLE" | "UNKNOWN";
  number: number;
  repository: { nameWithOwner: string };
  reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  reviewRequests: { nodes: { asCodeOwner: boolean; requestedReviewer: Reviewer | null }[] };
  reviewThreads: { nodes: { isResolved: boolean }[] };
  title: string;
  updatedAt: string;
  url: string;
};

type State = { color: string; glyph: string; label: string };

const QUERY = `
fragment pr on PullRequest {
  additions
  author { login }
  baseRefName
  bodyText
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
  deletions
  headRefName
  id
  isDraft
  mergeable
  number
  repository { nameWithOwner }
  reviewDecision
  reviewRequests(first: 20) { nodes { asCodeOwner requestedReviewer { __typename ... on User { id login } ... on Team { id name } } } }
  reviewThreads(first: 100) { nodes { isResolved } }
  title
  updatedAt
  url
}
{
  mine: search(query: "is:pr is:open archived:false author:@me sort:updated-desc", type: ISSUE, first: 50) { nodes { ...pr } }
  review: search(query: "is:pr is:open archived:false review-requested:@me sort:updated-desc", type: ISSUE, first: 50) { nodes { ...pr } }
}`;

const REMIND_MUTATION = `
mutation ($pullRequestId: ID!, $teamIds: [ID!], $userIds: [ID!]) {
  requestReviews(input: { pullRequestId: $pullRequestId, teamIds: $teamIds, userIds: $userIds, union: true }) { clientMutationId }
}`;

const GREEN = "var(--vscode-testing-iconPassed)";
const RED = "var(--vscode-testing-iconFailed)";
const ORANGE = "var(--vscode-charts-orange)";
const GREY = "var(--vscode-descriptionForeground)";

const relativeTime = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });

const timeAgo = (iso: string) => {
  const minutes = Math.round((Date.parse(iso) - Date.now()) / 60000);
  if (Math.abs(minutes) < 60) {
    return relativeTime.format(minutes, "minute");
  }
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) {
    return relativeTime.format(hours, "hour");
  }
  return relativeTime.format(Math.round(hours / 24), "day");
};

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const repoColor = (nameWithOwner: string) => {
  let hash = 0;
  for (const char of nameWithOwner) {
    hash = (hash * 31 + char.charCodeAt(0)) % 360;
  }
  return `hsl(${hash}, 65%, 55%)`;
};

const graphql = async (query: string, variables: object) => {
  const session = await vscode.authentication.getSession("github", ["repo", "read:org"], {
    createIfNone: true,
  });
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  return (await response.json()) as { data?: unknown; errors?: { message: string }[] };
};

const codeOwners = (pullRequest: PullRequest) =>
  pullRequest.reviewRequests.nodes.flatMap((request) =>
    request.asCodeOwner && request.requestedReviewer ? [request.requestedReviewer] : []
  );

const reviewerName = (reviewer: Reviewer) => (reviewer.__typename === "Team" ? reviewer.name : reviewer.login);

const unresolvedCount = (pullRequest: PullRequest) =>
  pullRequest.reviewThreads.nodes.filter((thread) => !thread.isResolved).length;

const prState = (pullRequest: PullRequest): State => {
  const checks = pullRequest.commits.nodes[0]?.commit.statusCheckRollup?.state;
  if (checks === "FAILURE" || checks === "ERROR") {
    return { color: RED, glyph: "✕", label: "Tests en échec" };
  }
  if (pullRequest.mergeable === "CONFLICTING") {
    return { color: RED, glyph: "!", label: "Conflits à résoudre" };
  }
  if (pullRequest.isDraft) {
    return { color: GREY, glyph: "✎", label: "Brouillon" };
  }
  if (checks === "PENDING" || checks === "EXPECTED") {
    return { color: ORANGE, glyph: "…", label: "Tests en cours" };
  }
  if (pullRequest.reviewDecision === "CHANGES_REQUESTED") {
    return { color: ORANGE, glyph: "↺", label: "Changements demandés" };
  }
  if (pullRequest.reviewDecision === "REVIEW_REQUIRED") {
    return { color: GREY, glyph: "◷", label: "En attente de review" };
  }
  if (pullRequest.mergeable === "MERGEABLE") {
    return { color: GREEN, glyph: "✓", label: "Prête à merger" };
  }
  return { color: GREY, glyph: "?", label: "Statut en calcul" };
};

const renderCard = (pullRequest: PullRequest, canRemind: boolean) => {
  const state = prState(pullRequest);
  const owners = canRemind ? codeOwners(pullRequest).map(reviewerName).join(", ") : "";
  const unresolved = unresolvedCount(pullRequest);
  const repo = pullRequest.repository.nameWithOwner;
  const description = pullRequest.bodyText.trim().slice(0, 200);
  return `
<article class="card" style="--repo: ${repoColor(repo)}">
  <div class="meta">
    <span class="repo">${escapeHtml(repo)}</span>
    <span>${timeAgo(pullRequest.updatedAt)}</span>
  </div>
  <button type="button" class="title" data-action="open" data-value="${escapeHtml(pullRequest.url)}">
    <span class="state" style="--state: ${state.color}" title="${state.label}">${state.glyph}</span>
    <strong>${escapeHtml(pullRequest.title)}</strong>
    <span class="muted">#${pullRequest.number}</span>
  </button>
  ${description ? `<p class="description">${escapeHtml(description)}</p>` : ""}
  <div class="tags">
    <span style="color: ${state.color}">${state.label}</span>
    ${unresolved > 0 ? `<span class="comments">${unresolved} commentaire(s) non résolu(s)</span>` : ""}
    <span class="muted">${escapeHtml(pullRequest.headRefName)} → ${escapeHtml(pullRequest.baseRefName)}</span>
    <span class="muted">par ${escapeHtml(pullRequest.author?.login ?? "inconnu")}</span>
    <span><span class="add">+${pullRequest.additions}</span> <span class="del">−${pullRequest.deletions}</span></span>
  </div>
  <div class="actions">
    <button type="button" class="folder" data-action="folder" data-value="${escapeHtml(repo)}">Ouvrir le dossier local</button>
    ${owners ? `<button type="button" class="remind" data-action="remind" data-value="${escapeHtml(pullRequest.id)}" title="Relancer ${escapeHtml(owners)}" aria-label="Relancer les code owners : ${escapeHtml(owners)}">🔔</button>` : ""}
  </div>
</article>`;
};

const renderSection = (label: string, pullRequests: PullRequest[], canRemind: boolean) => `
<h2>${label} <span class="muted">(${pullRequests.length})</span></h2>
${pullRequests.length > 0 ? pullRequests.map((pullRequest) => renderCard(pullRequest, canRemind)).join("") : `<p class="muted">Rien pour le moment.</p>`}`;

const renderPage = (nonce: string, body: string) => `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  body { padding: 0 8px 12px; font-size: var(--vscode-font-size); }
  h2 { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; margin: 16px 0 8px; }
  .muted { color: var(--vscode-descriptionForeground); }
  .card { border: 1px solid var(--repo); border-radius: 6px; padding: 8px 10px; margin-bottom: 14px; background: var(--vscode-sideBar-background); }
  .meta { display: flex; justify-content: space-between; font-size: 11px; color: var(--vscode-descriptionForeground); margin-bottom: 4px; }
  .repo { color: var(--repo); font-weight: 600; }
  button { font: inherit; color: inherit; background: none; border: none; padding: 0; cursor: pointer; text-align: left; }
  button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  .title { display: flex; gap: 6px; align-items: baseline; width: 100%; }
  .title:hover strong { text-decoration: underline; }
  .state { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 50%; background: var(--state); color: var(--vscode-editor-background); font-size: 10px; font-weight: 700; }
  .description { margin: 4px 0 6px; font-size: 12px; color: var(--vscode-descriptionForeground); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .tags { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 11px; }
  .comments { color: var(--vscode-charts-yellow); }
  .add { color: var(--vscode-gitDecoration-addedResourceForeground); }
  .del { color: var(--vscode-gitDecoration-deletedResourceForeground); }
  .actions { display: flex; justify-content: space-between; align-items: center; margin-top: 6px; }
  .folder { font-size: 11px; color: var(--vscode-textLink-foreground); }
  .remind { font-size: 14px; line-height: 1; }
  .remind:hover { transform: rotate(-15deg); }
  .folder:hover { text-decoration: underline; }
  .error { color: var(--vscode-errorForeground); }
</style>
</head>
<body>
${body}
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  document.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (button) {
      vscode.postMessage({ action: button.dataset.action, value: button.dataset.value });
    }
  });
</script>
</body>
</html>`;

const remoteMatches = (repoDir: string, nameWithOwner: string) => {
  const config = fs.readFileSync(path.join(repoDir, ".git", "config"), "utf8");
  return [...config.matchAll(/url\s*=\s*\S*github\.com[:/](\S+?)(?:\.git)?\s*$/gm)].some(
    (match) => match[1].toLowerCase() === nameWithOwner.toLowerCase()
  );
};

const findLocalRepo = (dir: string, nameWithOwner: string, depth: number): string | undefined => {
  if (fs.existsSync(path.join(dir, ".git", "config"))) {
    return remoteMatches(dir, nameWithOwner) ? dir : undefined;
  }
  if (depth === 0) {
    return undefined;
  }
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules") {
      const found = findLocalRepo(path.join(dir, entry.name), nameWithOwner, depth - 1);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
};

const openFolder = (nameWithOwner: string) => {
  const root = vscode.workspace
    .getConfiguration("gitorchestre")
    .get<string>("rootFolder", "~")
    .replace(/^~/, os.homedir());
  const folder = findLocalRepo(root, nameWithOwner, 3);
  if (!folder) {
    vscode.window.showWarningMessage(`Aucun clone local de ${nameWithOwner} trouvé dans ${root}`);
    return;
  }
  vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(folder), { forceNewWindow: true });
};

export const activate = (context: vscode.ExtensionContext) => {
  let mine: PullRequest[] = [];
  let review: PullRequest[] = [];
  let error: string | undefined;
  let view: vscode.WebviewView | undefined;

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
  status.command = "gitorchestre.prs.focus";

  const render = () => {
    if (review.length > 0) {
      status.text = `$(bell-dot) ${review.length} review(s)`;
      status.tooltip = review.map((pullRequest) => `${pullRequest.repository.nameWithOwner} #${pullRequest.number}`).join("\n");
      status.show();
    } else if (error) {
      status.text = "$(warning) GitOrchestre";
      status.tooltip = error;
      status.show();
    } else {
      status.hide();
    }
    if (!view) {
      return;
    }
    view.badge = review.length > 0 ? { value: review.length, tooltip: `${review.length} review(s) demandée(s)` } : undefined;
    const body =
      (error ? `<p class="error">${escapeHtml(error)}</p>` : "") +
      renderSection("Reviews demandées", review, false) +
      renderSection("Mes PR", mine, true);
    view.webview.html = renderPage(crypto.randomUUID(), body);
  };

  const refresh = async () => {
    try {
      const json = await graphql(QUERY, {});
      if (!json.data) {
        throw new Error(json.errors?.[0]?.message ?? "Réponse GitHub vide");
      }
      const data = json.data as { mine: { nodes: PullRequest[] }; review: { nodes: PullRequest[] } };
      mine = data.mine.nodes;
      review = data.review.nodes;
      error = undefined;
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    }
    render();
  };

  const remind = async (pullRequestId: string) => {
    const pullRequest = mine.find((candidate) => candidate.id === pullRequestId);
    if (!pullRequest) {
      return;
    }
    const owners = codeOwners(pullRequest);
    try {
      const json = await graphql(REMIND_MUTATION, {
        pullRequestId,
        teamIds: owners.filter((owner) => owner.__typename === "Team").map((owner) => owner.id),
        userIds: owners.filter((owner) => owner.__typename === "User").map((owner) => owner.id),
      });
      if (json.errors) {
        throw new Error(json.errors[0].message);
      }
      vscode.window.showInformationMessage(
        `Relance envoyée à ${owners.map(reviewerName).join(", ")} sur #${pullRequest.number}`
      );
    } catch (caught) {
      vscode.window.showErrorMessage(`Relance impossible : ${caught instanceof Error ? caught.message : String(caught)}`);
    }
  };

  const minutes = vscode.workspace.getConfiguration("gitorchestre").get<number>("refreshMinutes", 5);
  const timer = setInterval(refresh, minutes * 60 * 1000);

  context.subscriptions.push(
    status,
    { dispose: () => clearInterval(timer) },
    vscode.commands.registerCommand("gitorchestre.refresh", refresh),
    vscode.window.registerWebviewViewProvider("gitorchestre.prs", {
      resolveWebviewView: (resolved) => {
        view = resolved;
        view.webview.options = { enableScripts: true };
        view.webview.onDidReceiveMessage((message: { action: string; value: string }) => {
          if (message.action === "open" && message.value.startsWith("https://github.com/")) {
            vscode.env.openExternal(vscode.Uri.parse(message.value));
          }
          if (message.action === "folder") {
            openFolder(message.value);
          }
          if (message.action === "remind") {
            remind(message.value);
          }
        });
        view.onDidDispose(() => {
          view = undefined;
        });
        render();
      },
    })
  );

  refresh();
};

export const deactivate = () => {};
