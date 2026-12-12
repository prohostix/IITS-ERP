import { useEffect, useMemo, useState } from 'react';
import { UserPlus, Search } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import api from '@/lib/api';
import { formatDateDMY } from '@/lib/utils';
import { useDebouncedValue } from '@/lib/userDirectory';
import { toast } from 'sonner';

interface Product {
  id: string;
  name: string;
  code?: string | null;
  isActive: boolean;
}

interface Referral {
  id: string;
  productId: string;
  clientName: string;
  clientEmail?: string | null;
  clientPhone?: string | null;
  status: string;
  notes?: string | null;
  createdAt: string;
  product?: { id: string; name: string; code?: string | null } | null;
  referredBy?: { id: string; name: string } | null;
}

const STATUS_OPTIONS = [
  { value: 'new', label: 'New' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'converted', label: 'Converted' },
  { value: 'dropped', label: 'Dropped' },
] as const;

const STATUS_STYLE: Record<string, string> = {
  new: 'bg-blue-50 text-blue-700 border-blue-200',
  contacted: 'bg-amber-50 text-amber-700 border-amber-200',
  converted: 'bg-green-50 text-green-700 border-green-200',
  dropped: 'bg-slate-100 text-slate-600 border-slate-200',
};

export function ReferralsPanel() {
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [productFilter, setProductFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const debouncedSearch = useDebouncedValue(search, 300);

  useEffect(() => {
    api
      .get('/products')
      .then((res) => setProducts(res.data?.data || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadReferrals = async () => {
      setLoading(true);
      try {
        const params: Record<string, string> = {};
        const q = debouncedSearch.trim();
        if (q) params.search = q;
        if (productFilter !== 'all') params.productId = productFilter;
        if (statusFilter !== 'all') params.status = statusFilter;

        const res = await api.get('/client-referrals', { params });
        if (!cancelled) {
          setReferrals(res.data?.data || []);
        }
      } catch {
        if (!cancelled) {
          toast.error('Could not load referrals.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadReferrals();
    return () => {
      cancelled = true;
    };
  }, [debouncedSearch, productFilter, statusFilter]);

  const counts = useMemo(() => {
    const c = { total: referrals.length, new: 0, contacted: 0, converted: 0, dropped: 0 };
    for (const r of referrals) {
      if (r.status === 'new') c.new += 1;
      else if (r.status === 'contacted') c.contacted += 1;
      else if (r.status === 'converted') c.converted += 1;
      else if (r.status === 'dropped') c.dropped += 1;
    }
    return c;
  }, [referrals]);

  const handleStatusChange = async (referral: Referral, nextStatus: string) => {
    if (nextStatus === referral.status) return;
    setUpdatingId(referral.id);
    try {
      const res = await api.patch(`/client-referrals/${referral.id}/status`, { status: nextStatus });
      const updated = res.data?.data;
      setReferrals((prev) =>
        prev.map((row) => (row.id === referral.id ? updated || { ...row, status: nextStatus } : row))
      );
      toast.success('Status updated.');
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Could not update status.');
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold flex items-center gap-2">
          <UserPlus className="w-6 h-6 text-primary" /> Referrals
        </h2>
        <p className="text-sm text-muted-foreground mt-1">
          Sister-brand client referrals submitted across the organisation. Search, filter, and track follow-up status.
        </p>
      </div>

      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <CardTitle className="text-lg">All referrals</CardTitle>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center rounded-full border bg-muted/50 px-2.5 py-0.5 font-medium text-foreground">
              Total: {counts.total}
            </span>
            <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-medium ${STATUS_STYLE.new}`}>
              New: {counts.new}
            </span>
            <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-medium ${STATUS_STYLE.contacted}`}>
              Contacted: {counts.contacted}
            </span>
            <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-medium ${STATUS_STYLE.converted}`}>
              Converted: {counts.converted}
            </span>
            <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-medium ${STATUS_STYLE.dropped}`}>
              Dropped: {counts.dropped}
            </span>
          </div>
        </CardHeader>

        <CardContent>
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search client, phone, email, notes, product, or referrer..."
                className="pl-9"
              />
            </div>

            <Select value={productFilter} onValueChange={setProductFilter}>
              <SelectTrigger className="w-full sm:w-[200px]">
                <SelectValue placeholder="All products" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All products</SelectItem>
                {products.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}{p.code ? ` (${p.code})` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full sm:w-[170px]">
                <SelectValue placeholder="All statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {STATUS_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {loading ? (
            <p className="text-sm text-muted-foreground py-6 text-center">Loading...</p>
          ) : referrals.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">
              No referrals match your filters.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase text-muted-foreground border-b">
                    <th className="py-2 pr-3 font-medium">Product</th>
                    <th className="py-2 pr-3 font-medium">Referred by</th>
                    <th className="py-2 pr-3 font-medium">Client</th>
                    <th className="py-2 pr-3 font-medium">Phone</th>
                    <th className="py-2 pr-3 font-medium">Email</th>
                    <th className="py-2 pr-3 font-medium">Date referred</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {referrals.map((r) => (
                    <tr key={r.id} className="border-b last:border-0 align-top">
                      <td className="py-3 pr-3">
                        <div className="font-medium">{r.product?.name || '-'}</div>
                        {r.product?.code && (
                          <div className="text-xs text-muted-foreground">{r.product.code}</div>
                        )}
                      </td>
                      <td className="py-3 pr-3 text-muted-foreground">{r.referredBy?.name || '-'}</td>
                      <td className="py-3 pr-3">
                        <div className="font-medium">{r.clientName}</div>
                        {r.notes && (
                          <div className="text-xs text-muted-foreground mt-0.5 whitespace-pre-wrap">
                            {r.notes}
                          </div>
                        )}
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap text-muted-foreground">
                        {r.clientPhone || '-'}
                      </td>
                      <td className="py-3 pr-3 text-muted-foreground">{r.clientEmail || '-'}</td>
                      <td className="py-3 pr-3 whitespace-nowrap text-muted-foreground">
                        {formatDateDMY(r.createdAt) || '-'}
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap">
                        <Select
                          value={r.status}
                          onValueChange={(value) => handleStatusChange(r, value)}
                          disabled={updatingId === r.id}
                        >
                          <SelectTrigger
                            className={`h-7 w-[125px] rounded-full border px-2.5 text-xs font-medium ${STATUS_STYLE[r.status] || STATUS_STYLE.new}`}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {STATUS_OPTIONS.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value}>
                                {opt.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
