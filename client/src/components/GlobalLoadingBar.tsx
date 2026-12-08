import React from 'react';
import { useNetworkActivity } from '../services/networkActivity.ts';

/**
 * Global top indeterminate progress bar pinned across the entire viewport.
 * Automatically activates on any slow or in-flight API request (>120ms).
 */
export const GlobalLoadingBar: React.FC = () => {
  const { isLoading, label } = useNetworkActivity();

  if (!isLoading) return null;

  return (
    <div
      data-testid="global-loading-bar"
      role="progressbar"
      aria-label={label}
      aria-busy="true"
      className="fixed top-0 inset-x-0 z-[120] h-[3px] pointer-events-none overflow-hidden bg-indigo-500/15 dark:bg-indigo-400/15"
    >
      <div className="h-full bg-gradient-to-r from-transparent via-indigo-500 via-50% to-sky-400 dark:via-indigo-400 dark:to-fuchsia-400 agent-status-progress-bar" />
    </div>
  );
};
