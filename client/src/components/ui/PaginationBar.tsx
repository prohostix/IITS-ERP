import { Button } from '@/components/ui/button';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface PaginationState {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

interface PaginationBarProps {
  pagination: PaginationState;
  onPageChange: (nextPage: number) => void;
  className?: string;
}

export function PaginationBar({ pagination, onPageChange, className = '' }: PaginationBarProps) {
  const { page, limit, total, totalPages } = pagination;
  if (total <= 0) return null;

  const start = (page - 1) * limit + 1;
  const end = Math.min(page * limit, total);

  const safeTotalPages = Math.max(1, totalPages);

  const getPageNumbers = (): Array<number | 'ellipsis'> => {
    if (safeTotalPages <= 7) {
      return Array.from({ length: safeTotalPages }, (_, i) => i + 1);
    }
    const pages: Array<number | 'ellipsis'> = [1];
    const windowStart = Math.max(2, page - 1);
    const windowEnd = Math.min(safeTotalPages - 1, page + 1);
    if (windowStart > 2) pages.push('ellipsis');
    for (let p = windowStart; p <= windowEnd; p++) pages.push(p);
    if (windowEnd < safeTotalPages - 1) pages.push('ellipsis');
    pages.push(safeTotalPages);
    return pages;
  };

  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 py-3 px-1 text-sm text-muted-foreground ${className}`}>
      <span>
        Showing <strong className="text-foreground">{start}</strong>–<strong className="text-foreground">{end}</strong> of{' '}
        <strong className="text-foreground">{total}</strong>
      </span>
      <div className="flex items-center gap-1.5 flex-wrap">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft className="h-4 w-4 mr-1" />
          Previous
        </Button>
        {safeTotalPages > 1 ? (
          <div className="flex items-center gap-1">
            {getPageNumbers().map((item, idx) =>
              item === 'ellipsis' ? (
                <span key={`ellipsis-${idx}`} className="px-1.5 text-xs text-muted-foreground select-none">
                  …
                </span>
              ) : (
                <Button
                  key={item}
                  type="button"
                  variant={item === page ? 'default' : 'outline'}
                  size="sm"
                  className="min-w-8 px-2"
                  aria-current={item === page ? 'page' : undefined}
                  onClick={() => item !== page && onPageChange(item)}
                >
                  {item}
                </Button>
              )
            )}
          </div>
        ) : (
          <span className="text-xs font-medium px-2">
            Page {page} of {safeTotalPages}
          </span>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page >= safeTotalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next
          <ChevronRight className="h-4 w-4 ml-1" />
        </Button>
      </div>
    </div>
  );
}
