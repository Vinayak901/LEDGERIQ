import React from 'react';
import { AlertCircle, AlertTriangle, RefreshCw } from 'lucide-react';
import { LocalErrorCategory } from '../services/documentService';

const ERROR_CATEGORY_LABELS: Record<LocalErrorCategory, string> = {
  file_validation: 'File Validation Error',
  duplicate_file: 'Duplicate File Detected',
  storage_quota: 'Browser Storage Quota Error',
  not_found: 'Document Not Found',
  parse_error: 'File Parsing Error',
  unknown: 'Local Storage Error',
};

interface UploadDiagnosticsAlertProps {
  message: string;
  errorCode?: string | null;
  failureCategory?: LocalErrorCategory | null;
  onRetry?: (() => void) | null;
  onForceSaveDuplicate?: (() => void) | null;
}

export const UploadDiagnosticsAlert: React.FC<UploadDiagnosticsAlertProps> = ({
  message,
  errorCode,
  failureCategory,
  onRetry,
  onForceSaveDuplicate,
}) => {
  const isDuplicate = failureCategory === 'duplicate_file';

  return (
    <div
      className={`p-3.5 rounded-xl border text-xs space-y-2 ${
        isDuplicate
          ? 'bg-amber-50 border-amber-200 text-amber-900'
          : 'bg-red-50 border-red-200 text-red-800'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2 min-w-0">
          {isDuplicate ? (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          )}
          <div className="space-y-1.5 min-w-0">
            <div className="font-semibold break-words">{message}</div>
            {(failureCategory || errorCode) && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                {failureCategory && (
                  <span
                    className={`px-2 py-0.5 rounded border font-sans font-semibold ${
                      isDuplicate
                        ? 'bg-amber-100 border-amber-200 text-amber-800'
                        : 'bg-red-100 border-red-200 text-red-700'
                    }`}
                  >
                    {ERROR_CATEGORY_LABELS[failureCategory]}
                  </span>
                )}
                {errorCode && (
                  <span
                    className={`px-1.5 py-0.5 rounded border ${
                      isDuplicate
                        ? 'bg-amber-100 border-amber-200 text-amber-800'
                        : 'bg-red-100 border-red-200 text-red-700'
                    }`}
                  >
                    {errorCode}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isDuplicate && onForceSaveDuplicate && (
            <button
              type="button"
              onClick={onForceSaveDuplicate}
              className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-800 font-semibold hover:bg-amber-100/60 cursor-pointer"
            >
              Save Copy Anyway
            </button>
          )}
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-red-200 text-red-700 font-semibold hover:bg-red-100/50 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Retry</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
