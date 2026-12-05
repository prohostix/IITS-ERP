import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ShieldAlert, ArrowLeft } from 'lucide-react';

interface NotFoundPanelProps {
  title?: string;
  description?: string;
  onGoHome?: () => void;
}

export function NotFoundPanel({
  title = 'Page Not Available',
  description = 'The section you requested could not be found or you do not have permission to access it.',
  onGoHome,
}: NotFoundPanelProps) {
  return (
    <Card className="border-border/70 max-w-lg mx-auto my-12">
      <CardContent className="py-12 px-6 text-center space-y-4">
        <div className="mx-auto w-12 h-12 rounded-full bg-muted flex items-center justify-center">
          <ShieldAlert className="w-6 h-6 text-muted-foreground" />
        </div>
        <div className="space-y-1.5">
          <h3 className="text-lg font-semibold text-foreground">{title}</h3>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {onGoHome && (
          <Button type="button" variant="outline" size="sm" onClick={onGoHome}>
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to Overview
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
