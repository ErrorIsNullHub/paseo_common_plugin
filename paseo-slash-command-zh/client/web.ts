import { Platform } from "react-native";
import {
  createRowTranslator,
  type ElementLike,
  type ObserverConstructorLike,
} from "./row-translator.ts";

declare const document: { readonly body: ElementLike | null } | undefined;
declare const MutationObserver: ObserverConstructorLike | undefined;

export function installSlashCommandLocalization(): () => void {
  if (
    Platform.OS !== "web" ||
    typeof document === "undefined" ||
    typeof MutationObserver === "undefined" ||
    !document.body
  ) {
    return () => {};
  }

  return createRowTranslator(document.body, MutationObserver);
}
