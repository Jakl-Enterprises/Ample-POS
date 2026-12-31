"use client";

import { useRef, useState, useTransition } from "react";
import type { ProductImage } from "@/lib/types";
import {
  makeMainItemImage,
  removeItemImage,
  replaceItemImage,
  uploadItemImage,
} from "../catalog-actions";

/** Photos one item can have (the API's limit). */
const SPACES = 10;
const ACCEPT = "image/png,image/jpeg,image/webp";

/**
 * The item's photos at the top of the sidebar. The main photo is the button: "Add image" when there's none,
 * "Change image" when there are some. It opens the photo spaces: a filled one can be replaced, removed or made
 * the main photo; an empty one adds a photo; Add images adds several at once, never removing any.
 */
export function ItemPhotos({
  tenantId,
  productId,
  images,
  canManage,
}: {
  tenantId: string;
  productId: string;
  images: ProductImage[];
  canManage: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const addOne = useRef<HTMLInputElement>(null);
  const addMany = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replacing = useRef<string | null>(null);

  // Linked photos and ones kept in R2 load straight from their host; ones kept in the database through our own route.
  const src = (img: ProductImage, thumb?: boolean) =>
    (thumb ? img.thumbUrl : img.url) ?? `/b/${tenantId}/catalog/images/${img.id}${thumb ? "?size=thumb" : ""}`;
  const main = images[0];
  const free = SPACES - images.length;

  /** Runs the photo changes one at a time, showing what's happening; stops at the first error. */
  const run = (steps: { label: string; go: () => Promise<{ error?: string } | void | undefined> }[]) =>
    startTransition(async () => {
      setError(null);
      for (const step of steps) {
        setBusy(step.label);
        const result = await step.go();
        if (result && "error" in result && result.error) {
          setError(result.error);
          break;
        }
      }
      setBusy(null);
    });

  const formWith = (file: File) => {
    const form = new FormData();
    form.set("image", file);
    return form;
  };
  // One request per photo, so several large photos never go up in one too-big request.
  const add = (files: File[]) => {
    const take = files.slice(0, free);
    if (!take.length) return;
    if (files.length > free)
      setError(`Only ${free} more photo${free === 1 ? "" : "s"} fit, so the rest were left out.`);
    run(
      take.map((file, n) => ({
        label: take.length > 1 ? `Adding photo ${n + 1} of ${take.length}…` : "Adding photo…",
        go: () => uploadItemImage(tenantId, productId, undefined, formWith(file)),
      })),
    );
  };
  const picked = (input: HTMLInputElement | null) => {
    const files = [...(input?.files ?? [])];
    if (input) input.value = "";
    return files;
  };

  if (!canManage)
    return main ? (
      <a href={src(main)} target="_blank" rel="noopener noreferrer" className="block">
        <img
          src={src(main)}
          alt="Main photo"
          width={main.width ?? undefined}
          height={main.height ?? undefined}
          referrerPolicy="no-referrer"
          className="h-56 w-full rounded-lg border border-stone-200 bg-stone-50 object-contain"
        />
      </a>
    ) : (
      <div className="flex h-32 items-center justify-center rounded-lg border border-dashed border-stone-300 bg-stone-50 text-sm text-stone-500">
        No photo
      </div>
    );

  return (
    <section className="space-y-3">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="group relative block w-full overflow-hidden rounded-lg border border-stone-200 bg-stone-50 focus-visible:ring-3 focus-visible:ring-teal-600/25 focus-visible:outline-none"
      >
        {main ? (
          <>
            <img
              src={src(main)}
              alt="Main photo"
              width={main.width ?? undefined}
              height={main.height ?? undefined}
              referrerPolicy="no-referrer"
              className="h-56 w-full object-contain"
            />
            <span className="absolute inset-x-0 bottom-0 bg-navy/80 py-2 text-sm font-medium text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
              Change image
            </span>
          </>
        ) : (
          <span className="flex h-40 flex-col items-center justify-center gap-1 border border-dashed border-stone-300 text-sm font-medium text-brand group-hover:bg-brand-soft">
            <PlusIcon />
            Add image
          </span>
        )}
      </button>

      {open && (
        <div className="space-y-2 rounded-lg border border-stone-200 p-3">
          <ul className="grid grid-cols-5 gap-2" aria-label="Photos">
            {Array.from({ length: SPACES }, (_, i) => {
              const img = images[i];
              if (!img)
                return (
                  <li key={`empty-${i}`}>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => addOne.current?.click()}
                      aria-label="Add a photo"
                      title="Add a photo"
                      className="flex aspect-square w-full items-center justify-center rounded-md border border-dashed border-stone-300 text-stone-400 transition hover:border-brand hover:bg-brand-soft hover:text-brand disabled:opacity-50"
                    >
                      <PlusIcon />
                    </button>
                  </li>
                );
              return (
                <li key={img.id} className="group relative">
                  <img
                    src={src(img, true)}
                    referrerPolicy="no-referrer"
                    alt={i === 0 ? "Main photo" : `Photo ${i + 1}`}
                    width={80}
                    height={80}
                    className={`aspect-square w-full rounded-md border object-cover ${i === 0 ? "border-brand ring-2 ring-brand/30" : "border-stone-200"}`}
                  />
                  {i === 0 && (
                    <span className="absolute top-1 left-1 rounded bg-brand px-1 text-[10px] font-medium text-white">Main</span>
                  )}
                  {!img.uploaded && (
                    <span
                      className="absolute bottom-1 left-1 rounded bg-white/90 px-1 text-[10px] font-medium text-stone-700"
                      title="A linked photo, shown from its image host. A connected app's next sync can change it."
                    >
                      Linked
                    </span>
                  )}
                  {/* Shown on hover, or when one of its buttons has the keyboard focus. */}
                  <div className="absolute inset-0 flex flex-col items-stretch justify-center gap-0.5 rounded-md bg-navy/80 p-1 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
                    {i > 0 && (
                      <PhotoAction
                        disabled={busy !== null}
                        onClick={() => run([{ label: "Changing the main photo…", go: () => makeMainItemImage(tenantId, img.id) }])}
                        label={`Make photo ${i + 1} the main photo`}
                      >
                        Main
                      </PhotoAction>
                    )}
                    <PhotoAction
                      disabled={busy !== null}
                      onClick={() => {
                        replacing.current = img.id;
                        replaceInput.current?.click();
                      }}
                      label={`Replace photo ${i + 1}`}
                    >
                      Replace
                    </PhotoAction>
                    <PhotoAction
                      disabled={busy !== null}
                      onClick={() => run([{ label: "Removing photo…", go: () => removeItemImage(tenantId, img.id) }])}
                      label={`Remove photo ${i + 1}`}
                    >
                      Remove
                    </PhotoAction>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn-secondary"
              disabled={busy !== null || free === 0}
              onClick={() => addMany.current?.click()}
            >
              Add images
            </button>
            <span className="text-xs text-stone-500" aria-live="polite">
              {busy ?? (free === 0 ? "All 10 spaces are used." : "PNG, JPEG or WebP, up to 8 MB each. The first photo is the main one.")}
            </span>
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <input ref={addOne} type="file" accept={ACCEPT} hidden onChange={(e) => add(picked(e.currentTarget))} />
          <input ref={addMany} type="file" accept={ACCEPT} multiple hidden onChange={(e) => add(picked(e.currentTarget))} />
          <input
            ref={replaceInput}
            type="file"
            accept={ACCEPT}
            hidden
            onChange={(e) => {
              const [file] = picked(e.currentTarget);
              const id = replacing.current;
              if (file && id)
                run([{ label: "Replacing photo…", go: () => replaceItemImage(tenantId, id, undefined, formWith(file)) }]);
            }}
          />
        </div>
      )}
    </section>
  );
}

function PhotoAction({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="rounded px-1 py-0.5 text-[11px] font-medium text-white hover:bg-white/20 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M10 4v12M4 10h12" strokeLinecap="round" />
    </svg>
  );
}
