import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type PdfMake from 'pdfmake';
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import type { UsuarioAutenticado } from '../auth/types/auth.types';
import { MarcoLogicoService } from '../marco-logico/services/marco-logico.service';
import type { ArbolMarcoLogico } from '../marco-logico/types/marco-logico.types';
import type { Proyecto } from '../proyectos/entities/proyecto.entity';
import { ProyectosService } from '../proyectos/proyectos.service';

/**
 * pdfmake se carga al generar el primer PDF, no al importar el módulo: depende de fontkit, que es ESM, y Jest no lo
 * puede cargar. Cargado al inicio, rompía todas las pruebas e2e aunque ninguna genere un PDF. En ejecución normal
 * (Node 22 o más) no cambia nada.
 *
 * Las fuentes Roboto se cargan desde pdfmake/build/vfs_fonts (los .ttf en base64, dentro de un .js) y no desde
 * pdfmake/fonts/Roboto/*.ttf: en Vercel solo viajan los archivos que se cargan con require, y los .ttf sueltos no
 * llegaban a la función, así que todo PDF fallaba con 500.
 */
let motorPdf: typeof PdfMake | undefined;
function pdfmake(): typeof PdfMake {
  if (!motorPdf) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const motor = require('pdfmake') as typeof PdfMake;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const vfs = require('pdfmake/build/vfs_fonts') as Record<string, string>;
    const fuente = (archivo: string) => Buffer.from(vfs[archivo]!, 'base64');
    motor.setFonts({
      Roboto: {
        normal: fuente('Roboto-Regular.ttf'),
        bold: fuente('Roboto-Medium.ttf'),
        italics: fuente('Roboto-Italic.ttf'),
        bolditalics: fuente('Roboto-MediumItalic.ttf'),
      },
    } as unknown as Parameters<typeof motor.setFonts>[0]);
    // El reporte no carga imágenes ni archivos: ni del disco ni de internet
    motor.setLocalAccessPolicy(() => false);
    motor.setUrlAccessPolicy(() => false);
    motorPdf = motor;
  }
  return motorPdf;
}

const ETIQUETA_ESTADO: Record<string, string> = {
  PLANIFICACION: 'Planificación',
  EN_EJECUCION: 'En ejecución',
  PAUSADO: 'Pausado',
  CERRADO: 'Cerrado',
};

const ETIQUETA_ACTIVIDAD: Record<string, string> = {
  PENDIENTE: 'Pendiente',
  EN_CURSO: 'En curso',
  COMPLETADA: 'Completada',
  RETRASADA: 'Retrasada',
};

/** Monto "1850000.50" → "1.850.000,50 BOB" (formato es-BO). */
function formatoMoneda(monto: string | number, moneda: string): string {
  const n = typeof monto === 'string' ? Number(monto) : monto;
  const valor = new Intl.NumberFormat('es-BO', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(n) ? n : 0);
  return `${valor} ${moneda}`;
}

function formatoFecha(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Intl.DateTimeFormat('es-BO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(a, m - 1, d));
}

/** SGP-86: reporte de seguimiento (PDF) e indicadores (Excel) para el financiador. */
@Injectable()
export class ReportesService {
  constructor(
    private readonly proyectos: ProyectosService,
    private readonly marcoLogico: MarcoLogicoService,
  ) {}

  async generarPdf(proyectoId: string, usuario?: UsuarioAutenticado): Promise<Buffer> {
    const [proyecto, arbol] = await Promise.all([
      this.proyectos.obtenerPorId(proyectoId),
      this.marcoLogico.arbol(proyectoId, usuario),
    ]);
    return pdfmake().createPdf(this.definirPdf(proyecto, arbol)).getBuffer();
  }

  async generarExcel(proyectoId: string, usuario?: UsuarioAutenticado): Promise<Buffer> {
    const arbol = await this.marcoLogico.arbol(proyectoId, usuario);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'SGP Serfamilia';
    wb.created = new Date();
    wb.title = `Indicadores · ${arbol.proyecto.codigo}`;

    const hoja = wb.addWorksheet('Indicadores', {
      views: [{ state: 'frozen', ySplit: 1 }],
      properties: { defaultRowHeight: 18 },
    });

    hoja.columns = [
      { header: 'Código', key: 'codigo', width: 16 },
      { header: 'Descripción', key: 'descripcion', width: 55 },
      { header: 'Unidad', key: 'unidad', width: 16 },
      { header: 'Línea Base', key: 'lineaBase', width: 14 },
      { header: 'Meta', key: 'meta', width: 14 },
      { header: 'Valor Alcanzado', key: 'valorActual', width: 16 },
      { header: 'Cumplimiento (%)', key: 'cumplimientoPct', width: 18 },
    ];

    const encabezado = hoja.getRow(1);
    encabezado.height = 22;
    encabezado.eachCell((celda) => {
      celda.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
      celda.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1E3A5F' },
      };
      celda.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      celda.border = {
        top: { style: 'thin', color: { argb: 'FF0F172A' } },
        left: { style: 'thin', color: { argb: 'FF0F172A' } },
        bottom: { style: 'thin', color: { argb: 'FF0F172A' } },
        right: { style: 'thin', color: { argb: 'FF0F172A' } },
      };
    });

    for (const r of arbol.resultados) {
      for (const i of r.indicadores) {
        const fila = hoja.addRow({
          codigo: i.codigo,
          descripcion: i.descripcion,
          unidad: i.unidad,
          lineaBase: Number(i.lineaBase),
          meta: Number(i.meta),
          valorActual: Number(i.valorActual),
          cumplimientoPct: Number(i.cumplimientoPct),
        });

        fila.getCell('descripcion').alignment = { wrapText: true, vertical: 'middle' };
        fila.getCell('codigo').alignment = { vertical: 'middle' };
        fila.getCell('unidad').alignment = { vertical: 'middle', horizontal: 'center' };

        for (const key of ['lineaBase', 'meta', 'valorActual'] as const) {
          const celda = fila.getCell(key);
          celda.numFmt = '#,##0.00';
          celda.alignment = { horizontal: 'right', vertical: 'middle' };
        }
        const cumplimiento = fila.getCell('cumplimientoPct');
        cumplimiento.numFmt = '0.00';
        cumplimiento.alignment = { horizontal: 'center', vertical: 'middle' };

        fila.eachCell((celda) => {
          celda.border = {
            top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
            left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
            bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
            right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          };
        });
      }
    }

    if (hoja.rowCount === 1) {
      hoja.addRow(['—', 'Sin indicadores registrados en el marco lógico', '', '', '', '', '']);
    }

    const buffer = await wb.xlsx.writeBuffer();
    return Buffer.from(buffer);
  }

  private definirPdf(proyecto: Proyecto, arbol: ArbolMarcoLogico): TDocumentDefinitions {
    const filas: TableCell[][] = [
      [
        { text: 'Código', style: 'th', alignment: 'center' },
        { text: 'Resultado / Actividad', style: 'th' },
        { text: 'Estado', style: 'th', alignment: 'center' },
        { text: 'Cumplimiento %', style: 'th', alignment: 'center' },
      ],
    ];

    for (const r of arbol.resultados) {
      filas.push([
        {
          text: r.codigo,
          style: 'filaResultado',
          fillColor: '#E5E7EB',
          alignment: 'left',
        },
        {
          text: r.descripcion,
          style: 'filaResultado',
          fillColor: '#E5E7EB',
        },
        {
          text: 'Resultado',
          style: 'filaResultado',
          fillColor: '#E5E7EB',
          alignment: 'center',
        },
        {
          text: `${Number(r.cumplimientoPct).toFixed(1)} %`,
          style: 'filaResultado',
          fillColor: '#E5E7EB',
          alignment: 'center',
        },
      ]);

      for (const a of r.actividades) {
        filas.push([
          { text: a.codigo, style: 'filaActividad' },
          { text: a.nombre, style: 'filaActividad' },
          {
            text: ETIQUETA_ACTIVIDAD[a.estadoEfectivo] ?? a.estadoEfectivo.replaceAll('_', ' '),
            style: 'filaActividad',
            alignment: 'center',
          },
          {
            text: `${Number(a.cumplimientoPct).toFixed(1)} %`,
            style: 'filaActividad',
            alignment: 'center',
          },
        ]);
      }
    }

    const contenido: Content[] = [
      // Encabezado ejecutivo
      {
        table: {
          widths: ['*'],
          body: [
            [
              {
                stack: [
                  {
                    text: 'Reporte de Seguimiento de Proyecto',
                    style: 'titulo',
                    margin: [0, 0, 0, 10],
                  },
                  {
                    table: {
                      widths: ['auto', '*', 'auto', '*'],
                      body: [
                        [
                          { text: 'Código', style: 'metaLabel', border: [false, false, false, false] },
                          { text: proyecto.codigo, style: 'metaValor', border: [false, false, false, false] },
                          { text: 'Estado', style: 'metaLabel', border: [false, false, false, false] },
                          {
                            text: ETIQUETA_ESTADO[proyecto.estado] ?? proyecto.estado,
                            style: 'metaValor',
                            border: [false, false, false, false],
                          },
                        ],
                        [
                          { text: 'Nombre', style: 'metaLabel', border: [false, false, false, false] },
                          {
                            text: proyecto.nombre,
                            style: 'metaValor',
                            colSpan: 3,
                            border: [false, false, false, false],
                          },
                          {},
                          {},
                        ],
                        [
                          { text: 'Periodo', style: 'metaLabel', border: [false, false, false, false] },
                          {
                            text: `${formatoFecha(proyecto.fechaInicio)} – ${formatoFecha(proyecto.fechaFin)}`,
                            style: 'metaValor',
                            colSpan: 3,
                            border: [false, false, false, false],
                          },
                          {},
                          {},
                        ],
                      ],
                    },
                    layout: 'noBorders',
                  },
                ],
                fillColor: '#F8FAFC',
                border: [false, false, false, false],
                margin: [12, 12, 12, 12],
              },
            ],
          ],
        },
        layout: {
          hLineWidth: () => 0,
          vLineWidth: () => 0,
          paddingLeft: () => 0,
          paddingRight: () => 0,
          paddingTop: () => 0,
          paddingBottom: () => 0,
        },
        margin: [0, 0, 0, 16],
      },

      // Métricas clave
      {
        table: {
          widths: ['*', '*'],
          body: [
            [
              {
                stack: [
                  { text: 'Presupuesto total', style: 'kpiLabel' },
                  {
                    text: formatoMoneda(proyecto.presupuestoTotal, proyecto.moneda),
                    style: 'kpiValor',
                    margin: [0, 4, 0, 0],
                  },
                ],
                fillColor: '#F1F5F9',
                border: [false, false, false, false],
                margin: [10, 10, 10, 10],
              },
              {
                stack: [
                  { text: 'Avance físico del proyecto', style: 'kpiLabel' },
                  {
                    text: `${Number(proyecto.cumplimientoPct).toFixed(1)} %`,
                    style: 'kpiValor',
                    margin: [0, 4, 0, 0],
                  },
                ],
                fillColor: '#F1F5F9',
                border: [false, false, false, false],
                margin: [10, 10, 10, 10],
              },
            ],
          ],
        },
        layout: {
          hLineWidth: () => 0,
          vLineWidth: (i) => (i === 1 ? 1 : 0),
          vLineColor: () => '#CBD5E1',
          paddingLeft: () => 0,
          paddingRight: () => 0,
          paddingTop: () => 0,
          paddingBottom: () => 0,
        },
        margin: [0, 0, 0, 18],
      },

      {
        text: 'Resultados y actividades',
        style: 'seccion',
        margin: [0, 0, 0, 8],
      },
    ];

    if (filas.length > 1) {
      contenido.push({
        table: {
          headerRows: 1,
          widths: [72, '*', 78, 78],
          body: filas,
        },
        layout: {
          fillColor: (fila) => (fila === 0 ? '#333333' : null),
          hLineWidth: (i, node) => (i === 0 || i === 1 || i === node.table.body.length ? 0.8 : 0.4),
          vLineWidth: () => 0,
          hLineColor: () => '#CBD5E1',
          paddingLeft: () => 6,
          paddingRight: () => 6,
          paddingTop: () => 6,
          paddingBottom: () => 6,
        },
      });
    } else {
      contenido.push({
        text: 'Este proyecto todavía no tiene marco lógico registrado.',
        italics: true,
        color: '#64748b',
        margin: [0, 4, 0, 0],
      });
    }

    return {
      pageSize: 'A4',
      pageMargins: [48, 56, 48, 56],
      defaultStyle: { font: 'Roboto', fontSize: 10, color: '#0F172A' },
      content: contenido,
      styles: {
        titulo: { fontSize: 18, bold: true, color: '#0F172A' },
        metaLabel: { fontSize: 9, bold: true, color: '#64748B', margin: [0, 2, 8, 2] },
        metaValor: { fontSize: 10, color: '#0F172A', margin: [0, 2, 16, 2] },
        kpiLabel: { fontSize: 9, color: '#64748B', bold: true },
        kpiValor: { fontSize: 14, bold: true, color: '#0F172A' },
        seccion: { fontSize: 12, bold: true, color: '#1E3A5F' },
        th: { bold: true, fontSize: 9, color: '#FFFFFF' },
        filaResultado: { fontSize: 9, bold: true, color: '#111827' },
        filaActividad: { fontSize: 8.5, color: '#334155' },
      },
      footer: (pagina, total) => ({
        columns: [
          {
            text: 'SGP Serfamilia · Confidencial',
            fontSize: 8,
            color: '#94A3B8',
            margin: [48, 0, 0, 0],
          },
          {
            text: `Página ${pagina} de ${total}`,
            alignment: 'right',
            fontSize: 8,
            color: '#94A3B8',
            margin: [0, 0, 48, 0],
          },
        ],
        margin: [0, 16, 0, 0],
      }),
    };
  }
}