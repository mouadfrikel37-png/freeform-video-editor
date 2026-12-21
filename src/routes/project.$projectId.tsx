import { createFileRoute, Link, Outlet, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AlertTriangle, Check, Clapperboard, CloudOff, Gamepad2, LayoutGrid, MicVocal, Loader2, Redo2, Scissors, SlidersHorizontal, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ExportDialog } from "@/components/editor/ExportDialog";
import { FindBestClipsDialog } from "@/components/editor/FindBestClipsDialog";
import { GenerateClipsDialog } from "@/components/editor/GenerateClipsDialog";
import { IconButton } from "@/components/editor/Transport";
import { relink } from "@/editor/actions";
import { grantAccess } from "@/editor/media";
import { useEditor } from "@/editor/store";

export const Route = createFileRoute("/project/$projectId")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Trimline — editor" },
      { name: "description", content: "Edit a recording on a multitrack timeline, mark ranges and generate short clips." },
      { property: "og:title", content: "Trimline — editor" },
      { property: "og:description", content: "Edit a recording on a multitrack timeline, mark ranges and generate short clips." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ProjectLayout,
});

const tab = "flex h-8 items-center gap-1.5 rounded-sm px-2.5 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground data-[status=active]:bg-secondary data-[status=active]:text-foreground";

function ProjectLayout() {
  const { projectId } = Route.useParams();
  const navigate = useNavigate();
  const status = useEditor((s) => s.status);
  const project = useEditor((s) => s.project);
  const save = useEditor((s) => s.save);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const target = useEditor((s) => s.target);
  const { open, undo, redo, mutate, openDialog } = useEditor.getState();
  const [name, setName] = useState("");

  useEffect(() => void open(projectId), [projectId, open]);
  useEffect(() => setName(project?.name ?? ""), [project?.name]);

  if (status === "notfound")
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3">
        <h1 className="text-base font-semibold">This project is not on this computer</h1>
        <p className="text-muted-foreground">It may have been deleted, or it was created in another browser profile.</p>
        <Button asChild>
          <Link to="/">Back to projects</Link>
        </Button>
      </div>
    );
  if (status !== "ready" || !project || project.id !== projectId)
    return (
      <div className="flex h-screen items-center justify-center gap-2 text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin" /> Opening project…
      </div>
    );

  return (
    <div className="flex h-screen flex-col">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b bg-panel px-2">
        <IconButton label="All projects" asChild>
          <Link to="/">
            <Clapperboard className="text-primary" />
          </Link>
        </IconButton>
        <input
          aria-label="Project name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name !== project.name && mutate((p) => void (p.name = name.trim()))}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className="h-7 w-44 min-w-0 rounded-sm border border-transparent bg-transparent px-2 text-sm font-medium hover:border-border focus:border-ring"
        />
        <span className="flex w-24 items-center gap-1 text-xs text-muted-foreground" role="status" aria-live="polite">
          {save === "saved" ? <Check className="size-3.5 text-success" /> : save === "error" ? <CloudOff className="size-3.5 text-destructive" /> : <Loader2 className="size-3.5 animate-spin" />}
          {save === "saved" ? "Saved" : save === "error" ? "Not saved" : "Saving…"}
        </span>
        <IconButton label="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}>
          <Undo2 />
        </IconButton>
        <IconButton label="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={redo}>
          <Redo2 />
        </IconButton>
        <nav aria-label="Workspace" className="mx-auto flex items-center gap-1">
          <Link to="/project/$projectId" params={{ projectId }} activeOptions={{ exact: true }} className={tab}>
            <SlidersHorizontal className="size-3.5" /> Editor
          </Link>
          <Link to="/project/$projectId/clips" params={{ projectId }} className={tab}>
            <LayoutGrid className="size-3.5" /> Clips
            <span className="timecode rounded-sm bg-muted px-1 text-[10px]">{project.clips.length}</span>
          </Link>
          <Link to="/project/$projectId/gaming" params={{ projectId }} className={tab}>
            <Gamepad2 className="size-3.5" /> Gaming Mode
          </Link>
          <Link to="/project/$projectId/podcast" params={{ projectId }} className={tab}>
            <MicVocal className="size-3.5" /> Podcast Mode
          </Link>
        </nav>
        <Button
          size="sm"
          className="h-8"
          onClick={() => {
            if (!project.assets.length) {
              toast.info("Import a video first, then generate clips from it.");
              void navigate({ to: "/project/$projectId", params: { projectId } });
              return;
            }
            openDialog({ kind: "generate", source: target });
          }}
        >
          <Scissors /> Generate Clips
        </Button>
      </header>
      <OfflineBanner />
      <div className="min-h-0 flex-1">
        <Outlet />
      </div>
      <GenerateClipsDialog />
      <FindBestClipsDialog />
      <ExportDialog />
    </div>
  );
}

function OfflineBanner() {
  const project = useEditor((s) => s.project);
  const missing = useEditor((s) => s.missing);
  const needs = useEditor((s) => s.needsPermission);
  if (!project || (!missing.length && !needs.length)) return null;
  const allow = async () => {
    for (const id of needs) await grantAccess(id);
    await useEditor.getState().refreshFiles();
  };
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-warning/10 px-3 py-1.5 text-xs">
      <AlertTriangle className="size-3.5 text-warning" />
      {needs.length > 0 && (
        <>
          <span>
            {needs.length} file{needs.length > 1 ? "s need" : " needs"} permission to be read again.
          </span>
          <Button size="sm" variant="secondary" className="h-6 px-2 text-xs" onClick={() => void allow()}>
            Allow access
          </Button>
        </>
      )}
      {missing.map((id) => {
        const a = project.assets.find((x) => x.id === id);
        return a ? (
          <span key={id} className="flex items-center gap-1.5">
            <span className="max-w-48 truncate">{a.name} is offline.</span>
            <Button size="sm" variant="secondary" className="h-6 px-2 text-xs" onClick={() => void relink(a)}>
              Relink
            </Button>
          </span>
        ) : null;
      })}
      <span className="text-muted-foreground">Your edits are kept.</span>
    </div>
  );
}
