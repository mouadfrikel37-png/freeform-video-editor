import { createFileRoute } from "@tanstack/react-router";
import { StackedModePage } from "@/components/editor/StackedModePage";

export const Route = createFileRoute("/project/$projectId/podcast")({ component: () => <StackedModePage mode="podcast" /> });
