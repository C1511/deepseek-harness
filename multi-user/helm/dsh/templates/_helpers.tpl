{{- define "dsh.claim" -}}
{{ default (printf "%s-data" .Release.Name) .Values.storage.existingClaim }}
{{- end }}
{{- define "dsh.labels" -}}
app.kubernetes.io/instance: {{ .Release.Name }}
dsh-role: portal
{{- end }}
{{- define "dsh.siteRoot" -}}
{{- printf "%s/%s" (.Values.postgres.dataParent | trimSuffix "/") .Release.Namespace -}}
{{- end -}}
{{- define "dsh.localPath" -}}
{{- if .Values.postgres -}}
{{- printf "%s/pgdata-mount/site" (include "dsh.siteRoot" .) -}}
{{- else -}}{{ .Values.storage.localPath }}{{- end -}}
{{- end -}}
