import { useAppStore } from "../stores/appStore";
import { STEP_LABELS, type Step } from "../lib/types";

export function StepIndicator() {
  const { currentStep, setStep, images } = useAppStore();

  return (
    <div className="flex items-center gap-1 px-6 py-3 bg-zinc-900 border-b border-zinc-700">
      {STEP_LABELS.map((label, i) => {
        const isActive = currentStep === i;
        const isCompleted = currentStep > i;
        const isClickable = i <= currentStep || (i === 1 && images.length > 0);

        return (
          <div key={label} className="flex items-center">
            {i > 0 && (
              <div className={`w-12 h-px mx-2 ${isCompleted ? "bg-blue-500" : "bg-zinc-700"}`} />
            )}
            <button
              onClick={() => isClickable && setStep(i as Step)}
              disabled={!isClickable}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
                isActive
                  ? "bg-blue-500/20 text-blue-400 ring-1 ring-blue-500/50"
                  : isCompleted
                  ? "text-blue-400 hover:bg-zinc-800"
                  : isClickable
                  ? "text-zinc-400 hover:bg-zinc-800"
                  : "text-zinc-600 cursor-not-allowed"
              }`}
            >
              <span
                className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
                  isActive
                    ? "bg-blue-500 text-white"
                    : isCompleted
                    ? "bg-blue-500/30 text-blue-400"
                    : "bg-zinc-800 text-zinc-500"
                }`}
              >
                {isCompleted ? "✓" : i + 1}
              </span>
              {label}
            </button>
          </div>
        );
      })}
    </div>
  );
}
