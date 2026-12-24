import { useRef, useState, type ChangeEvent } from 'react';
import { Upload } from 'lucide-react';
import { errorMessage, uploadFile, type FileAsset } from '@/lib/api';
import { toast } from '@/stores/toast';
import { Button, type ButtonSize, type ButtonVariant } from '@/components/ui/Button';

export function UploadButton({
  purpose,
  bookingId,
  accept = 'image/jpeg,image/png,image/webp,application/pdf',
  label = 'Upload file',
  onUploaded,
  variant = 'outline',
  size = 'sm',
  disabled = false,
  className,
  maxSizeMb = 10,
}: {
  purpose: string;
  bookingId?: string;
  accept?: string;
  label?: string;
  onUploaded: (asset: FileAsset) => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  className?: string;
  maxSizeMb?: number;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const handleChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > maxSizeMb * 1024 * 1024) {
      toast.error('File is too large', `The maximum upload size is ${maxSizeMb} MB.`);
      return;
    }
    setBusy(true);
    try {
      const asset = await uploadFile(file, purpose, bookingId);
      onUploaded(asset);
      toast.success('File uploaded', asset.fileName);
    } catch (err) {
      toast.error('Upload failed', errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <input ref={inputRef} type="file" accept={accept} className="hidden" onChange={handleChange} tabIndex={-1} />
      <Button type="button" variant={variant} size={size} loading={busy} disabled={disabled} onClick={() => inputRef.current?.click()} className={className}>
        {!busy && <Upload className="h-3.5 w-3.5" aria-hidden />}
        {busy ? 'Uploading…' : label}
      </Button>
    </>
  );
}
