import pdfmake from 'pdfmake';

import { DeploymentReport } from '../deployment-report.types';
import { ReportDocumentContext } from './deployment-report-format';
import { REPORT_PDF_FONT, buildDeploymentReportPdfDocument } from './deployment-report-pdf-document';

/** PDFKit's built-in Helvetica faces, so no font files ship with the server. */
const HELVETICA_FACES = {
  normal: 'Helvetica',
  bold: 'Helvetica-Bold',
  italics: 'Helvetica-Oblique',
  bolditalics: 'Helvetica-BoldOblique',
};
const BUILT_IN_FONT_NAMES = new Set(Object.values(HELVETICA_FACES));

pdfmake.setFonts({ [REPORT_PDF_FONT]: HELVETICA_FACES });
// Nothing is fetched while rendering (the logo arrives as a data URL), and the only
// "local files" pdfmake may open are the built-in font names above.
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((path) => BUILT_IN_FONT_NAMES.has(path));

/** Render the deployment report PDF. */
export async function buildDeploymentReportPdf(report: DeploymentReport, context: ReportDocumentContext): Promise<Buffer> {
  return pdfmake.createPdf(buildDeploymentReportPdfDocument(report, context)).getBuffer();
}
