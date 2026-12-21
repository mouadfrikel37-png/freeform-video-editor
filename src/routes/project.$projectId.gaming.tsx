import { createFileRoute } from "@tanstack/react-router";
import { StackedModePage } from "@/components/editor/StackedModePage";

export const Route = createFileRoute("/project/$projectId/gaming")({ component: () => <StackedModePage mode="gaming" /> });
