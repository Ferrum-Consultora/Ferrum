import { http } from './http';

/** Dispara la descarga de un Blob creando un `<a>` temporal. */
function forzarDescarga(blob: Blob, nombreArchivo: string): void {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombreArchivo;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}

/** SGP-86: PDF de seguimiento del proyecto. */
export async function descargarReportePdf(proyectoId: string): Promise<void> {
  const { data } = await http.get<Blob>(`/proyectos/${proyectoId}/reportes/pdf`, {
    responseType: 'blob',
    timeout: 60_000,
  });
  forzarDescarga(data, 'Reporte_Proyecto.pdf');
}

/** SGP-86: exporta los I.O.V. a Excel. */
export async function exportarIndicadoresExcel(proyectoId: string): Promise<void> {
  const { data } = await http.get<Blob>(`/proyectos/${proyectoId}/reportes/excel`, {
    responseType: 'blob',
    timeout: 60_000,
  });
  forzarDescarga(data, 'Indicadores_Proyecto.xlsx');
}
