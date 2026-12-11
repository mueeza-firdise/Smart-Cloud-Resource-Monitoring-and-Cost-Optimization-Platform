import React, {useEffect, useRef, useState} from 'react';
import {
  AlertCircle,
  FileSpreadsheet,
  FileText,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {MarkdownContent} from './MarkdownContent';
import type {DocumentAnalysisItem} from '../types';

interface DocumentAnalysisViewProps {
  token: string;
  getFreshToken?: () => Promise<string | null>;
}

const ACCEPTED_EXTENSIONS = ['.pdf', '.docx', '.xlsx', '.pptx'] as const;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

const EXT_MIME_MAP: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

const PROMPT_PRESETS = [
  'Summarize key points & extract metrics',
  'Audit SLA, cost, and capacity risks',
  'Extract structured tables & budget figures',
];

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFormatLabel(fileName: string, mimeType: string): string {
  const ext = fileName.slice(fileName.lastIndexOf('.')).toLowerCase();
  if (ext === '.pdf' || mimeType === 'application/pdf') return 'PDF';
  if (ext === '.docx' || mimeType.includes('wordprocessingml')) return 'DOCX';
  if (ext === '.xlsx' || mimeType.includes('spreadsheetml')) return 'XLSX';
  if (ext === '.pptx' || mimeType.includes('presentationml')) return 'PPTX';
  return 'DOC';
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read file contents.'));
    reader.readAsDataURL(file);
  });
}

export function DocumentAnalysisView({token, getFreshToken}: DocumentAnalysisViewProps) {
  const [analyses, setAnalyses] = useState<DocumentAnalysisItem[]>([]);
  const [selectedAnalysis, setSelectedAnalysis] = useState<DocumentAnalysisItem | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(true);

  const [selectedFile, setSelectedFile] = useState<{
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    dataBase64: string;
  } | null>(null);
  const [prompt, setPrompt] = useState(PROMPT_PRESETS[0]);
  const [dragActive, setDragActive] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function resolveAuthToken(): Promise<string> {
    if (getFreshToken) {
      const fresh = await getFreshToken();
      if (fresh) return fresh;
    }
    return token;
  }

  useEffect(() => {
    let active = true;
    async function loadHistory() {
      setLoadingHistory(true);
      try {
        const authToken = await resolveAuthToken();
        const res = await fetch('/api/documents/history', {
          headers: {Authorization: `Bearer ${authToken}`},
        });
        const data = await res.json();
        if (!res.ok) {
          if (active) setErrorMsg(data.error || 'Failed to load saved document analyses.');
          return;
        }
        if (active && Array.isArray(data.analyses)) {
          setAnalyses(data.analyses);
          if (data.analyses.length > 0) {
            setSelectedAnalysis(data.analyses[0]);
          }
        }
      } catch {
        if (active) setErrorMsg('Unable to load document analysis history.');
      } finally {
        if (active) setLoadingHistory(false);
      }
    }
    void loadHistory();
    return () => {
      active = false;
    };
  }, [token]);

  async function handleFileSelection(file: File | undefined | null) {
    if (!file) return;
    setErrorMsg(null);

    const lowerName = file.name.toLowerCase();
    const matchedExt = ACCEPTED_EXTENSIONS.find((ext) => lowerName.endsWith(ext));
    if (!matchedExt) {
      setErrorMsg('Unsupported file format. Please select a .pdf, .docx, .xlsx, or .pptx file.');
      return;
    }

    if (file.size === 0) {
      setErrorMsg('The selected file is empty.');
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      setErrorMsg('File exceeds the 25 MB size limit.');
      return;
    }

    try {
      const base64 = await readFileAsBase64(file);
      const mimeType = EXT_MIME_MAP[matchedExt] || file.type;
      setSelectedFile({
        fileName: file.name,
        mimeType,
        sizeBytes: file.size,
        dataBase64: base64,
      });
    } catch {
      setErrorMsg('Could not read the selected document from disk.');
    }
  }

  async function handleAnalyze(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!selectedFile || analyzing) return;

    setAnalyzing(true);
    setErrorMsg(null);
    try {
      const authToken = await resolveAuthToken();
      const res = await fetch('/api/documents/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          fileName: selectedFile.fileName,
          mimeType: selectedFile.mimeType,
          dataBase64: selectedFile.dataBase64,
          prompt: prompt.trim() || PROMPT_PRESETS[0],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || `Document analysis failed (HTTP ${res.status}).`);
        return;
      }
      if (data.analysis) {
        const created = data.analysis as DocumentAnalysisItem;
        setAnalyses((prev) => [created, ...prev]);
        setSelectedAnalysis(created);
      }
    } catch {
      setErrorMsg('Network error while uploading and analyzing the document.');
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleDeleteAnalysis(docId: number) {
    setErrorMsg(null);
    try {
      const authToken = await resolveAuthToken();
      const res = await fetch(`/api/documents/${docId}`, {
        method: 'DELETE',
        headers: {Authorization: `Bearer ${authToken}`},
      });
      if (!res.ok) {
        setErrorMsg('Unable to delete saved document analysis.');
        return;
      }
      setAnalyses((prev) => {
        const next = prev.filter((item) => item.id !== docId);
        if (selectedAnalysis?.id === docId) {
          setSelectedAnalysis(next[0] ?? null);
        }
        return next;
      });
    } catch {
      setErrorMsg('Network error while deleting analysis.');
    }
  }

  return (
    <div className="space-y-6">
      {/* Upload & Extraction Composer */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Analyze Docs &amp; Infrastructure Files
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Upload cloud invoices, SLA contracts, capacity workbooks, or architecture decks (.pdf, .docx, .xlsx, .pptx up to 25 MB) for Gemini 4 Hydrogen extraction and Q&amp;A.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Model: gemini-4-hydrogen
          </span>
        </div>

        <form onSubmit={handleAnalyze} className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              void handleFileSelection(e.dataTransfer.files?.[0]);
            }}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`border-2 border-dashed rounded-xl p-6 transition-colors cursor-pointer ${
              dragActive
                ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                : 'border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-500 bg-slate-50/60 dark:bg-slate-950/40'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.xlsx,.pptx"
              onChange={(e) => {
                void handleFileSelection(e.target.files?.[0]);
                e.target.value = '';
              }}
              className="hidden"
            />

            {selectedFile ? (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="p-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 shrink-0">
                    <FileSpreadsheet className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {selectedFile.fileName}
                    </div>
                    <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                      {getFormatLabel(selectedFile.fileName, selectedFile.mimeType)} ·{' '}
                      {formatFileSize(selectedFile.sizeBytes)} · Ready for extraction
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedFile(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Remove File</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 text-center sm:text-left">
                <div className="flex items-center gap-3.5">
                  <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 shrink-0">
                    <Upload className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Drop a document here or click to browse
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Supports PDF, Word (.docx), Excel (.xlsx), and PowerPoint (.pptx) up to 25 MB
                    </div>
                  </div>
                </div>
                <span className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0">
                  Choose File
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {PROMPT_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setPrompt(preset)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  prompt === preset
                    ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              maxLength={2000}
              disabled={analyzing}
              placeholder="Ask a specific question about the uploaded file or request fields to extract..."
              className="flex-1 px-4 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
            <button
              type="submit"
              disabled={!selectedFile || analyzing}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>{analyzing ? 'Analyzing File...' : 'Analyze Document'}</span>
            </button>
          </div>
        </form>

        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2.5 px-4 py-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* Results & Saved Analyses Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
          {!selectedAnalysis ? (
            <div className="py-12 text-center space-y-2">
              <FileText className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                No document analysis selected
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                Upload a `.pdf`, `.docx`, `.xlsx`, or `.pptx` file above to extract an executive summary, key points, structured data table, and grounded answers saved to your workspace.
              </p>
            </div>
          ) : (
            <>
              <div className="pb-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-mono tabular-nums text-blue-600 dark:text-blue-400 font-semibold">
                    {getFormatLabel(selectedAnalysis.fileName, selectedAnalysis.mimeType)} ·{' '}
                    {formatFileSize(selectedAnalysis.fileSizeBytes)} · {selectedAnalysis.model}
                  </div>
                  <h3 className="font-display text-base font-bold text-slate-900 dark:text-white mt-0.5 truncate">
                    {selectedAnalysis.fileName}
                  </h3>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Prompt: <span className="text-slate-700 dark:text-slate-300">{selectedAnalysis.prompt}</span>
                  </div>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  {new Date(selectedAnalysis.createdAt).toLocaleString()}
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Executive Summary
                </h4>
                <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  {selectedAnalysis.summary}
                </p>
              </div>

              {selectedAnalysis.keyPoints.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Key Points
                  </h4>
                  <ul className="space-y-2 text-sm text-slate-700 dark:text-slate-300">
                    {selectedAnalysis.keyPoints.map((pt, idx) => (
                      <li key={`${idx}-${pt.slice(0, 16)}`} className="flex items-start gap-2.5">
                        <span className="font-mono tabular-nums text-xs font-bold text-blue-600 dark:text-blue-400 mt-0.5 shrink-0">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="leading-relaxed">{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {selectedAnalysis.structuredData.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Extracted Structured Data
                  </h4>
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                          <th className="py-2 px-3 font-semibold">Section</th>
                          <th className="py-2 px-3 font-semibold">Field</th>
                          <th className="py-2 px-3 font-semibold">Extracted Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {selectedAnalysis.structuredData.map((row, idx) => (
                          <tr key={`${row.section}-${row.field}-${idx}`}>
                            <td className="py-2 px-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {row.section}
                            </td>
                            <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-200">
                              {row.field}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              {row.value}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Document-Grounded Answer
                </h4>
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                  <MarkdownContent content={selectedAnalysis.answer} />
                </div>
              </div>
            </>
          )}
        </div>

        {/* Saved Cloud SQL Document History */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-baseline justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Saved Document Analyses
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {analyses.length} stored
            </span>
          </div>

          {loadingHistory ? (
            <div className="text-xs text-slate-500 dark:text-slate-400 py-4">
              Loading saved analyses...
            </div>
          ) : analyses.length === 0 ? (
            <div className="text-xs text-slate-500 dark:text-slate-400 py-4 leading-relaxed">
              Analyzed documents are stored in Cloud SQL so you can revisit extracted tables and answers anytime.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[580px] overflow-y-auto">
              {analyses.map((item) => {
                const isSelected = selectedAnalysis?.id === item.id;
                return (
                  <div
                    key={item.id}
                    className={`py-3 px-2.5 rounded-lg flex items-start justify-between gap-2 transition-colors ${
                      isSelected
                        ? 'bg-blue-50/80 dark:bg-blue-950/40'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedAnalysis(item)}
                      className="flex-1 text-left min-w-0 cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {item.fileName}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                        {getFormatLabel(item.fileName, item.mimeType)} ·{' '}
                        {formatFileSize(item.fileSizeBytes)} · {item.structuredData.length} fields
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                        {item.prompt}
                      </div>
                    </button>

                    <button
                      type="button"
                      aria-label={`Delete analysis for ${item.fileName}`}
                      onClick={() => void handleDeleteAnalysis(item.id)}
                      className="p-1.5 text-slate-400 hover:text-red-600 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
