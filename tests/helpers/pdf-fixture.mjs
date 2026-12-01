// Synthetic, valid PDF 1.4 with independent page objects and text streams.
// No provider/model is faked: production PDF.js reads these exact bytes.
export function pdfFixture(pages) {
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'],kids=[]
 const add=s=>{objects.push(s);return objects.length}
 for(const lines of pages){const stream=lines.map((s,i)=>`BT /F1 10 Tf 40 ${750-i*18} Td (${s.replace(/[\\()]/g,c=>'\\'+c)}) Tj ET`).join('\n'),content=add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${content} 0 R >>`))}
 return serializePdf(objects, kids)
}

// Each page paints a single JPEG XObject. There is no font or text layer.
export function scannedPdfFixture(images, width, height) {
 const objects = ['<< /Type /Catalog /Pages 2 0 R >>', ''], kids = []
 for (const image of images) {
  const imageId = objects.push(Buffer.concat([
   Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`),
   image,
   Buffer.from('\nendstream'),
  ]))
  const stream = `q ${width} 0 0 ${height} 0 0 cm /Scan Do Q`
  const content = objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  kids.push(objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Scan ${imageId} 0 R >> >> /Contents ${content} 0 R >>`))
 }
 return serializePdf(objects, kids)
}

function serializePdf(objects, kids) {
 objects[1] = `<< /Type /Pages /Kids [${kids.map(n => n + ' 0 R').join(' ')}] /Count ${kids.length} >>`
 const parts = [Buffer.from('%PDF-1.4\n')], offsets = []
 let offset = parts[0].length
 for (const [i, body] of objects.entries()) {
  const object = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(body), Buffer.from('\nendobj\n')])
  offsets.push(offset)
  parts.push(object)
  offset += object.length
 }
 const xref = offsets.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')
 parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`))
 return Buffer.concat(parts)
}
export const socReport=(opinion='unqualified')=>pdfFixture([
 ['SOC 2 Type II','Period: 2026-01-01 to 2026-03-31','Service auditor: Harbour Assurance LLP','Opinion: '+opinion,'Issued: 2026-08-01'],
 ['Tested-control exception: Two user access reviews were performed late.','CUEC 1: Review all supplier account access every quarter.','CUEC 2: Encrypt customer exports before transmission.','Subservice organization: North Cloud Inc, carve-out treatment.'],
])
