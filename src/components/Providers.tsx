"use client";

import { SessionProvider } from "next-auth/react";
import { InstallProvider } from "./InstallApp";
import AmbientMotionPolicy from "./AmbientMotionPolicy";
import {ComposerInputMemoryProvider} from "./summons/ComposerInputMemory";

export default function Providers({ children }: { children: React.ReactNode }) {
  return <SessionProvider><InstallProvider><AmbientMotionPolicy /><ComposerInputMemoryProvider>{children}</ComposerInputMemoryProvider></InstallProvider></SessionProvider>;
}
