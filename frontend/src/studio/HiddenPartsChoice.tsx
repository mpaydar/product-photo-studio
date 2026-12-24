import type { HiddenParts } from "./edits";
import { Button } from "./ui";
import { Drawn, QuestionFrame } from "./VersionChoice";

/**
 * A photo that was retaken while its edit still hides parts, perhaps made for the earlier picture. The app can't know,
 * so the seller looks at them on the new photo. Either way it's read for serials again: a part kept can sit in the
 * wrong place and miss one.
 */
export function HiddenPartsChoice({ imageId, question, onAnswer, onClose }: {
  imageId: string;
  question: HiddenParts;
  onAnswer: (keep: boolean) => Promise<boolean>;
  onClose: () => void;
}) {
  return (
    <QuestionFrame title="This photo was retaken" line="Are these hidden parts in the right place?" onClose={onClose}>
      {(busy, answer) => (
        <Drawn imageId={imageId} state={question.state} label="The new photo with its hidden parts" height="h-[44dvh]" maxHeight="max-h-[44dvh]">
          {(drawn, again) => (
            <>
              {/* Never kept unseen */}
              {drawn === "failed" && <p className="text-sm text-warn">The hidden parts can&apos;t be shown on the new photo.</p>}
              <div className="grid gap-2 sm:grid-cols-2">
                {drawn === "failed"
                  ? <Button className="min-h-11" onClick={again}>Try again</Button>
                  : <Button className="min-h-11" disabled={busy || drawn !== "yes"} onClick={() => answer(() => onAnswer(true))}>Keep them</Button>}
                <Button className="min-h-11" disabled={busy} onClick={() => answer(() => onAnswer(false))}>Remove them and check again</Button>
              </div>
            </>
          )}
        </Drawn>
      )}
    </QuestionFrame>
  );
}
