"use client";

import { useEffect, useRef, useState } from "react";
import { Eye } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/app/components/ui/card";
import type { TemplateInfo } from "@/lib/communication/api-types";
import { commApi } from "./communication-client";
import {
  EmptyLine,
  ErrorBox,
  LoadingBlock,
  PageTitle,
  PreviewFrame,
  WidthToggle,
  useLoad,
} from "./CommonParts";

/** Valeurs par défaut d'un modèle, telles que renvoyées par le serveur. */
export function templateDefaults(template: TemplateInfo) {
  return {
    templateKey: template.key,
    preheader: template.defaultPreheader,
    fields: Object.fromEntries(template.fields.map((field) => [field.key, field.defaultValue])),
    links: Object.fromEntries(template.links.map((link) => [link.key, link.defaultUrl])),
  };
}

export function TemplatesPage() {
  const { data, error, loading, reload } = useLoad(() => commApi.templates(), "templates");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [width, setWidth] = useState<600 | 375>(600);
  const [html, setHtml] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const previewRef = useRef<HTMLDivElement>(null);
  const selected = data?.find((template) => template.key === selectedKey) ?? null;

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    void commApi.previewTemplate(templateDefaults(selected)).then((result) => {
      if (cancelled) return;
      setPreviewLoading(false);
      if (result.ok && result.data) setHtml(result.data.html);
      else {
        setHtml(null);
        setPreviewError(result.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selected]);

  return (
    <div className="space-y-5">
      <PageTitle
        title="Modèles"
        description="Les modèles sont préparés par l'équipe technique. Ici, vous les consultez avec leurs valeurs par défaut."
      />
      {loading && !data ? (
        <LoadingBlock label="Chargement des modèles…" />
      ) : error ? (
        <ErrorBox message={error} onRetry={reload} />
      ) : !data || data.length === 0 ? (
        <EmptyLine>Aucun modèle disponible.</EmptyLine>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <ul className="space-y-3">
            {data.map((template) => {
              const active = template.key === selectedKey;
              return (
                <li key={template.key}>
                  <Card className={active ? "border-primary" : undefined}>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base">{template.name}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm">
                      <p className="text-muted-foreground">{template.description}</p>
                      <dl className="space-y-1 text-xs text-muted-foreground">
                        <div>
                          <dt className="inline font-medium text-foreground">
                            Objet par défaut :{" "}
                          </dt>
                          <dd className="inline">{template.defaultSubject}</dd>
                        </div>
                        <div>
                          <dt className="inline font-medium text-foreground">Champs : </dt>
                          <dd className="inline">
                            {template.fields.length === 0
                              ? "aucun"
                              : template.fields.map((field) => field.label).join(", ")}
                          </dd>
                        </div>
                        <div>
                          <dt className="inline font-medium text-foreground">Liens : </dt>
                          <dd className="inline">
                            {template.links.length === 0
                              ? "aucun"
                              : template.links.map((link) => link.label).join(", ")}
                          </dd>
                        </div>
                      </dl>
                      <Button
                        type="button"
                        variant={active ? "default" : "outline"}
                        size="sm"
                        aria-pressed={active}
                        onClick={() => {
                          setSelectedKey(template.key);
                          // Sur téléphone, l'aperçu est sous la liste : on y amène l'écran.
                          if (window.innerWidth < 1024) {
                            window.setTimeout(
                              () =>
                                previewRef.current?.scrollIntoView?.({
                                  behavior: "smooth",
                                  block: "start",
                                }),
                              50
                            );
                          }
                        }}
                      >
                        <Eye className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        Aperçu
                      </Button>
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>

          <div
            ref={previewRef}
            className="min-w-0 scroll-mt-16 space-y-3 lg:sticky lg:top-4 lg:self-start"
          >
            {selected ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium text-foreground">{selected.name}</p>
                  <WidthToggle width={width} onChange={setWidth} />
                </div>
                <PreviewFrame
                  html={html}
                  loading={previewLoading}
                  error={previewError}
                  width={width}
                  title={`Aperçu du modèle ${selected.name}`}
                />
              </>
            ) : (
              <EmptyLine>Choisissez un modèle pour voir son aperçu.</EmptyLine>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
