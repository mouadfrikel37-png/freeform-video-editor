import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Clapperboard, FolderOpen, Plus, Trash2, WifiOff } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ModelsPanel, StoragePanel } from "@/components/editor/SetupPanels";
import { IconButton } from "@/components/editor/Transport";
import { deleteProject, listProjects, putProject } from "@/editor/db";
import { newProject } from "@/editor/store";
import type { ProjectSummary } from "@/editor/types";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Trimline — projects" },
      { name: "description", content: "Start or reopen a project. Trimline cuts long recordings into short clips, captions them and exports them on your own computer." },
      { property: "og:title", content: "Trimline — projects" },
      { property: "og:description", content: "Start or reopen a project. Everything is edited and exported on your own computer." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Home,
});

function Home() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [removing, setRemoving] = useState<ProjectSummary | null>(null);
  const load = () => listProjects().then(setProjects).catch(() => setProjects([]));
  useEffect(() => void load(), []);

  const create = async () => {
    const p = newProject(name.trim() || "Untitled project");
    await putProject(p);
    await navigate({ to: "/project/$projectId", params: { projectId: p.id } });
  };

  return (
    <div className="h-screen overflow-y-auto">
      <header className="flex items-center gap-3 border-b bg-panel px-6 py-3">
        <Clapperboard className="size-5 text-primary" />
        <h1 className="text-base font-semibold tracking-tight">Trimline</h1>
        <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
          <WifiOff className="size-3.5" /> No account. Your videos never leave this computer.
        </span>
      </header>
      <main className="mx-auto grid max-w-6xl gap-6 p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <section aria-labelledby="projects-h" className="min-w-0">
          <div className="mb-3 flex items-center gap-3">
            <h2 id="projects-h" className="text-sm font-semibold">Projects</h2>
            <Button size="sm" className="ml-auto" onClick={() => (setName(""), setCreating(true))}>
              <Plus /> New Project
            </Button>
          </div>
          {projects === null ? (
            <div className="space-y-2" aria-busy>
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-14 animate-pulse rounded-md bg-card" />
              ))}
            </div>
          ) : projects.length === 0 ? (
            <div className="rounded-md border border-dashed p-8">
              <FolderOpen className="size-8 text-muted-foreground" />
              <h3 className="mt-3 text-sm font-semibold">No projects yet</h3>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
                <li>Create a project and import a long recording.</li>
                <li>Mark a range, or let the app suggest the best moments.</li>
                <li>Generate clips, caption the ones you like, and export.</li>
              </ol>
              <Button className="mt-4" onClick={() => (setName(""), setCreating(true))}>
                <Plus /> New Project
              </Button>
            </div>
          ) : (
            <ul className="space-y-2">
              {projects.map((p) => (
                <li key={p.id} className="group flex items-center gap-3 rounded-md border bg-card pr-2 hover:border-primary/60">
                  <Link to="/project/$projectId" params={{ projectId: p.id }} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3">
                    <FolderOpen className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{p.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {p.assetCount} file{p.assetCount === 1 ? "" : "s"} · {p.clipCount} clip{p.clipCount === 1 ? "" : "s"} · edited {new Date(p.updatedAt).toLocaleString()}
                      </span>
                    </span>
                    <span className="text-xs text-primary opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">Open Project</span>
                  </Link>
                  <IconButton label={`Delete project ${p.name}`} onClick={() => setRemoving(p)}>
                    <Trash2 />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className="space-y-6">
          <ModelsPanel />
          <StoragePanel />
        </div>
      </main>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="pname">Project name</Label>
              <Input id="pname" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Untitled project" />
            </div>
            <DialogFooter>
              <Button type="submit">Create</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{removing?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>The project, its clips and captions are removed from this app. Your original video files and anything you exported are not touched.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                if (removing) await deleteProject(removing.id);
                setRemoving(null);
                void load();
              }}
            >
              Delete project
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
