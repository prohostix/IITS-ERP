import { useEffect, useState } from 'react';
import { UserPlus, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import api from '@/lib/api';
import { toast } from 'sonner';

interface Product {
  id: string;
  name: string;
  code?: string | null;
  isActive: boolean;
}

interface Referral {
  id: string;
  clientName: string;
  clientEmail?: string | null;
  clientPhone?: string | null;
  status: string;
  createdAt: string;
  product?: { id: string; name: string; code?: string | null } | null;
  referredBy?: { id: string; name: string } | null;
}

const STATUS_STYLE: Record<string, string> = {
  new: 'bg-blue-50 text-blue-700 border-blue-200',
  contacted: 'bg-amber-50 text-amber-700 border-amber-200',
  converted: 'bg-green-50 text-green-700 border-green-200',
  dropped: 'bg-slate-100 text-slate-600 border-slate-200',
};

const emptyForm = { productId: '', clientName: '', clientEmail: '', clientPhone: '', notes: '' };

export function ReferPanel() {
  const [products, setProducts] = useState<Product[]>([]);
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [form, setForm] = useState({ ...emptyForm });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [prodRes, mineRes] = await Promise.all([
        api.get('/products'),
        api.get('/client-referrals/mine'),
      ]);
      setProducts(prodRes.data?.data || []);
      setReferrals(mineRes.data?.data || []);
    } catch {
      toast.error('Could not load products or referrals.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const submit = async () => {
    setError(null);
    if (!form.productId) {
      setError('Choose a product.');
      return;
    }
    if (!form.clientName.trim()) {
      setError('Enter the client name.');
      return;
    }
    if (!form.clientEmail.trim() && !form.clientPhone.trim()) {
      setError('Enter an email or a phone number for the client.');
      return;
    }
    setSubmitting(true);
    try {
      await api.post('/client-referrals', {
        productId: form.productId,
        clientName: form.clientName.trim(),
        clientEmail: form.clientEmail.trim() || null,
        clientPhone: form.clientPhone.trim() || null,
        notes: form.notes.trim(),
      });
      toast.success('Referral added.');
      setForm({ ...emptyForm });
      await load();
    } catch (err: any) {
      const message = err?.response?.data?.message || 'Could not save the referral.';
      setError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold flex items-center gap-2">
          <UserPlus className="w-6 h-6 text-primary" /> Refer a client
        </h2>
        <p className="text-sm text-muted-foreground mt-1">
          Pass a client to one of our sister-brand products. One referral per client per product, across the whole organisation.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">New referral</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Product</Label>
              <Select
                value={form.productId || undefined}
                onValueChange={(value) => setForm({ ...form, productId: value })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Choose a product" />
                </SelectTrigger>
                <SelectContent>
                  {products.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}{p.code ? ` (${p.code})` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Client name</Label>
              <Input
                value={form.clientName}
                onChange={(e) => setForm({ ...form, clientName: e.target.value })}
                placeholder="Client or company name"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Email</Label>
                <Input
                  type="email"
                  value={form.clientEmail}
                  onChange={(e) => setForm({ ...form, clientEmail: e.target.value })}
                  placeholder="client@example.com"
                />
              </div>
              <div className="space-y-2">
                <Label>Phone</Label>
                <Input
                  value={form.clientPhone}
                  onChange={(e) => setForm({ ...form, clientPhone: e.target.value })}
                  placeholder="+91 98765 43210"
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Email or phone, at least one.</p>

            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="What are they interested in?"
                rows={3}
              />
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <Button onClick={submit} disabled={submitting || loading} className="w-full">
              {submitting ? 'Saving...' : 'Add referral'}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">My referrals</CardTitle>
          </CardHeader>
          <CardContent>
            {referrals.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                Nothing referred yet. Your referrals show here with their status.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase text-muted-foreground border-b">
                      <th className="py-2 pr-3 font-medium">Client</th>
                      <th className="py-2 pr-3 font-medium">Product</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {referrals.map((r) => (
                      <tr key={r.id} className="border-b last:border-0 align-top">
                        <td className="py-3 pr-3">
                          <div className="font-medium">{r.clientName}</div>
                          <div className="text-xs text-muted-foreground">
                            {[r.clientEmail, r.clientPhone].filter(Boolean).join(' / ') || '-'}
                          </div>
                        </td>
                        <td className="py-3 pr-3">{r.product?.name || '-'}</td>
                        <td className="py-3 pr-3">
                          <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[r.status] || STATUS_STYLE.new}`}>
                            {r.status === 'converted' && <CheckCircle2 className="w-3 h-3" />}
                            {r.status}
                          </span>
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
    </div>
  );
}
