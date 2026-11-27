import { CONTINUATION_RETRY_MS, PROVIDER_LIMIT_AUTO_RESUME_MS } from "./runtime-config.ts";

interface ProviderLimitAutoResumeDeps {
  onTimer: (goalId: string) => boolean;
  onChange?: () => void;
  onSettled?: () => void;
  onError: (error: unknown) => void;
}

interface ProviderLimitAutoResumeScheduler {
  clear: () => void;
  isScheduledFor: (goalId: string) => boolean;
  schedule: (goalId: string) => void;
}

export function createProviderLimitAutoResumeScheduler(
  deps: ProviderLimitAutoResumeDeps,
): ProviderLimitAutoResumeScheduler {
  let scheduledGoalId: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;

  const clear = (): void => {
    generation += 1;
    const changed = scheduledGoalId !== null;
    scheduledGoalId = null;
    if (changed) deps.onChange?.();
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const scheduleTimer = (goalId: string, delayMs: number): void => {
    const timerGeneration = generation;
    if (scheduledGoalId !== goalId) {
      scheduledGoalId = goalId;
      deps.onChange?.();
    }
    timer = setTimeout(() => {
      try {
        timer = null;
        if (timerGeneration !== generation || scheduledGoalId !== goalId) {
          return;
        }
        if (!deps.onTimer(goalId)) {
          if (timerGeneration === generation && scheduledGoalId === goalId) {
            scheduleTimer(goalId, CONTINUATION_RETRY_MS);
          }
          return;
        }
        if (timerGeneration === generation && scheduledGoalId === goalId) {
          scheduledGoalId = null;
          deps.onChange?.();
        }
      } catch (error) {
        clear();
        deps.onError(error);
      } finally { deps.onSettled?.(); }
    }, delayMs);
    timer.unref();
  };

  const schedule = (goalId: string): void => {
    clear();
    scheduleTimer(goalId, PROVIDER_LIMIT_AUTO_RESUME_MS);
  };

  const isScheduledFor = (goalId: string): boolean => scheduledGoalId === goalId;

  return { clear, isScheduledFor, schedule };
}
