import type {
  DuplexPlan,
  PhysicalSheet,
  PrintLayout,
  PrintSettings,
  PrintSide,
  ReloadProfile,
  Rotation,
} from "@printer/contracts";
import { cloneSide, repeatCopies } from "./print-layout";
import { validRotation } from "./geometry";

export type DuplexState =
  | "prepared"
  | "frontSubmitted"
  | "awaitingReload"
  | "backSubmitted"
  | "interrupted";
export type DuplexEvent =
  "submitFront" | "frontComplete" | "continue" | "interrupt" | "restart";

function blankBack(front: PrintSide): PrintSide {
  return {
    ...front,
    rotation: 0,
    cells: front.cells.map((cell) => ({ ...cell, pageId: null, rotation: 0 })),
  };
}

/** The measured reload profile uses portrait long-edge binding as its rotation reference. */
export function planDuplex(
  layout: PrintLayout,
  settings: PrintSettings,
  profile: ReloadProfile,
): DuplexPlan {
  if (!profile?.verified)
    throw new Error(
      "Manual duplex requires a verified reload calibration profile",
    );
  if (!profile.instruction.trim())
    throw new Error("The verified reload instruction is required");
  validRotation(profile.backRotation);
  if (settings.sides !== "manual-duplex")
    throw new Error("Duplex planning requires manual-duplex settings");
  if (settings.binding !== "long" && settings.binding !== "short")
    throw new Error("Invalid duplex binding");
  if (
    settings.orientation !== "portrait" &&
    settings.orientation !== "landscape"
  )
    throw new Error("Invalid duplex orientation");
  const pairs: PhysicalSheet[] = [];
  for (let index = 0; index < layout.sides.length; index += 2) {
    const front = cloneSide(layout.sides[index]);
    pairs.push({
      front,
      back: layout.sides[index + 1]
        ? cloneSide(layout.sides[index + 1])
        : blankBack(front),
    });
  }
  const sheets = repeatCopies(
    pairs,
    settings.copies,
    settings.collate,
    (pair) => ({ front: cloneSide(pair.front), back: cloneSide(pair.back!) }),
  );
  const rotation =
    (profile.backRotation +
      (settings.binding === "short" ? 180 : 0) +
      (settings.orientation === "landscape" ? 180 : 0)) %
    360;
  const frontPass = sheets.map((sheet) => cloneSide(sheet.front));
  const backs = sheets.map((sheet) => cloneSide(sheet.back!));
  if (profile.reverseBacks) backs.reverse();
  const backPass = backs.map((back) => ({
    ...back,
    rotation: ((back.rotation + rotation) % 360) as Rotation,
  }));
  return { sheets, frontPass, backPass, instruction: profile.instruction };
}

export function advanceDuplex(
  state: DuplexState,
  event: DuplexEvent,
): DuplexState {
  if (
    ![
      "prepared",
      "frontSubmitted",
      "awaitingReload",
      "backSubmitted",
      "interrupted",
    ].includes(state)
  )
    throw new Error("Unknown duplex state");
  if (event === "interrupt" || event === "restart") return "interrupted";
  if (state === "prepared" && event === "submitFront") return "frontSubmitted";
  if (state === "frontSubmitted" && event === "frontComplete")
    return "awaitingReload";
  if (state === "awaitingReload" && event === "continue")
    return "backSubmitted";
  throw new Error(`Duplex action ${event} is invalid while ${state}`);
}
