// Replaces a button's leading icon while it works; the label stays and the width doesn't change.
import { CircleNotch } from "@phosphor-icons/react";
export function Spinner() {
  return <CircleNotch aria-hidden="true" className="animate-spin" style={{ animationDuration: "800ms" }} />;
}
