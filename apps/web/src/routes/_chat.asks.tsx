import { createFileRoute } from "@tanstack/react-router";

import { AsksPage } from "../components/asks/AsksPage";

export const Route = createFileRoute("/_chat/asks")({
  component: AsksPage,
});
