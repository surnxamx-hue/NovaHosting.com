import { useState } from 'react';
import { Server } from 'lucide-react';

export function SmartImage({
  src,
  alt,
  className = '',
  fallbackTitle,
}: {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
}) {
  const [errored, setErrored] = useState(false);

  if (errored) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center bg-slate-900 text-slate-300 p-6 ${className}`}
      >
        <Server className="w-8 h-8 text-blue-500 mb-2" />
        <p className="text-xs font-mono text-center text-slate-400">{fallbackTitle || alt}</p>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setErrored(true)}
      className={className}
    />
  );
}
