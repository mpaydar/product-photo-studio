import type { ReactNode } from "react";
import { StepIndicator } from "./StepIndicator";
import { ImageSidebar } from "./ImageSidebar";
import { useAppStore } from "../stores/appStore";

interface LayoutProps {
  children: ReactNode;
  bottomBar?: ReactNode;
}

export function Layout({ children, bottomBar }: LayoutProps) {
  const { images } = useAppStore();

  return (
    <div className="h-screen flex flex-col bg-zinc-950">
      {/* Header */}
      <header className="flex items-center justify-between px-6 py-3 bg-zinc-900 border-b border-zinc-700">
        <h1 className="text-lg font-bold text-zinc-100 tracking-tight">
          Product Photo Studio
        </h1>
        <span className="text-xs text-zinc-500">Local</span>
      </header>

      {/* Step Indicator */}
      <StepIndicator />

      {/* Main area */}
      <div className="flex-1 flex overflow-hidden">
        {images.length > 0 && <ImageSidebar />}
        <main className="flex-1 flex flex-col overflow-hidden">
          <div className="flex-1 overflow-auto p-6">
            {children}
          </div>
          {bottomBar && (
            <div className="px-6 py-3 bg-zinc-900 border-t border-zinc-700 flex items-center justify-between">
              {bottomBar}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
