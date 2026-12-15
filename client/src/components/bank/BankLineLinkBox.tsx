import { useCallback, useEffect, useState } from 'react';
import { Building2, Calendar, CheckCircle2, Landmark, RefreshCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import api from '@/lib/api';

export interface MatchableBankLine {
  id: string;
  txnDate: string;
  description: string;
  reference: string | null;
  debit: number;
  credit: number;
  lineAmount: number;
  allocated: number;
  remaining: number;
  state: 'unmatched' | 'partial';
  eligible: boolean;
  ineligibleReason: string | null;
}

export interface BankLineLinkBoxProps {
  amount: number;
  date: string;
  direction: 'in' | 'out';
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  disabled?: boolean;
}

function fmtINR(n: number): string {
  return `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDMY(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function BankLineLinkBox({
  amount,
  date,
  direction,
  selectedId,
  onSelect,
  disabled = false,
}: BankLineLinkBoxProps) {
  const [lines, setLines] = useState<MatchableBankLine[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const safeAmount = Number(amount) || 0;
  const safeDate = date || new Date().toISOString().slice(0, 10);

  const fetchLines = useCallback(async () => {
    if (safeAmount <= 0) {
      setLines([]);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.get('/finance/bank-reconciliation/lines/matchable', {
        params: { amount: safeAmount, date: safeDate, direction },
      });
      const list: MatchableBankLine[] = res.data?.data || [];
      setLines(list);
      if (selectedId && !list.some((l) => l.id === selectedId && l.eligible)) {
        onSelect(null);
      }
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(msg || 'Could not load matching bank statement lines.');
    } finally {
      setLoading(false);
    }
  }, [safeAmount, safeDate, direction, selectedId, onSelect]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchLines();
    }, 200);
    return () => clearTimeout(timer);
  }, [fetchLines]);

  return (
    <Card className="border-border/80 bg-muted/20">
      <CardContent className="p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Landmark className="w-4 h-4 text-primary" />
            <span className="text-xs font-semibold text-foreground">
              Link to Bank Statement Line (Optional)
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {selectedId && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-muted-foreground"
                disabled={disabled}
                onClick={() => onSelect(null)}
              >
                Clear
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs gap-1"
              disabled={disabled || loading || safeAmount <= 0}
              onClick={fetchLines}
            >
              <RefreshCw className={cn('w-3 h-3', loading && 'animate-spin')} />
              Search again
            </Button>
          </div>
        </div>

        {/* Search Criteria Chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary" className="text-[11px] font-medium">
            Amount: {safeAmount > 0 ? fmtINR(safeAmount) : 'Enter amount'}
          </Badge>
          <Badge variant="secondary" className="text-[11px] font-medium gap-1">
            <Calendar className="w-3 h-3" />
            {fmtDMY(safeDate)} ± 7 days
          </Badge>
          <Badge variant="outline" className="text-[11px] font-medium">
            Unmatched or Partial ({direction === 'in' ? 'Credits' : 'Debits'})
          </Badge>
        </div>

        {error && (
          <p className="text-xs text-destructive">{error}</p>
        )}

        {safeAmount <= 0 ? (
          <div className="rounded-md border border-dashed border-border py-4 px-3 text-center text-xs text-muted-foreground">
            Enter a valid payment amount above to search matching bank statement lines.
          </div>
        ) : loading ? (
          <div className="rounded-md border border-dashed border-border py-4 px-3 text-center text-xs text-muted-foreground">
            Searching bank statement lines...
          </div>
        ) : lines.length === 0 ? (
          <div className="rounded-md border border-dashed border-border py-4 px-3 text-center text-xs text-muted-foreground space-y-1">
            <Search className="w-4 h-4 mx-auto opacity-50" />
            <p className="font-medium text-foreground">No matching bank lines found</p>
            <p>
              No unmatched or partial {direction === 'in' ? 'credit' : 'debit'} lines within 7 days of{' '}
              {fmtDMY(safeDate)}. You can still record without linking and link later in Bank Reconciliation.
            </p>
          </div>
        ) : (
          <div className="max-h-52 overflow-y-auto space-y-1.5 pr-0.5">
            {lines.map((line) => {
              const isSelected = selectedId === line.id;
              const isDisabled = disabled || !line.eligible;
              return (
                <label
                  key={line.id}
                  className={cn(
                    'flex items-start gap-2.5 rounded-lg border p-2.5 text-xs transition-colors',
                    isDisabled
                      ? 'border-border/50 bg-muted/40 opacity-55 cursor-not-allowed'
                      : isSelected
                        ? 'border-primary bg-primary/5 cursor-pointer'
                        : 'border-border/70 bg-card hover:bg-muted/30 cursor-pointer'
                  )}
                >
                  <input
                    type="radio"
                    name="bank-line-link-choice"
                    checked={isSelected}
                    disabled={isDisabled}
                    onChange={() => !isDisabled && onSelect(line.id)}
                    className="mt-0.5 accent-primary"
                  />
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-semibold text-foreground whitespace-nowrap">
                          {fmtDMY(line.txnDate)}
                        </span>
                        {line.reference && (
                          <span className="font-mono text-[11px] text-muted-foreground truncate">
                            {line.reference}
                          </span>
                        )}
                        {line.state === 'partial' && (
                          <Badge
                            variant="outline"
                            className="text-[10px] px-1.5 py-0 border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300"
                          >
                            Partial
                          </Badge>
                        )}
                      </div>
                      <div className="text-right whitespace-nowrap">
                        <span className="font-bold text-foreground">{fmtINR(line.lineAmount)}</span>
                        <span className="text-[11px] text-muted-foreground ml-1.5">
                          (Rem: {fmtINR(line.remaining)})
                        </span>
                      </div>
                    </div>
                    <p className="text-[11px] text-muted-foreground line-clamp-1">
                      {line.description}
                    </p>
                    {!line.eligible && line.ineligibleReason && (
                      <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        {line.ineligibleReason}
                      </p>
                    )}
                    {isSelected && (
                      <p className="text-[11px] font-medium text-primary flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" />
                        Selected — will allocate {fmtINR(safeAmount)} on save
                      </p>
                    )}
                  </div>
                </label>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export { Building2 };
