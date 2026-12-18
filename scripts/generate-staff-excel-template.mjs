import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import { buildStaffTemplateWorkbook } from '../src/utils/staffExcel.js';

const outDir = path.resolve(process.cwd(), 'public', 'templates');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'Mau_Import_Can_Bo_Lanh_Dao.xlsx');

const defaultUnits = [
  { code: 'VP', name: 'Văn phòng HĐND và UBND', shortName: 'VP.HĐND&UBND' },
  { code: 'VHXH', name: 'Phòng Văn hóa - Xã hội', shortName: 'Phòng VHXH' },
  { code: 'KTHTDT', name: 'Phòng Kinh tế, Hạ tầng và Đô thị', shortName: 'Phòng KTHTĐT' },
  { code: 'TTPVHCC', name: 'Trung tâm Phục vụ Hành chính công', shortName: 'TTPVHCC' },
  { code: 'BCHQS', name: 'Ban Chỉ huy Quân sự phường', shortName: 'BCHQS' },
  { code: 'TTCUDVC', name: 'Trung tâm Cung ứng dịch vụ công', shortName: 'TTCUDVC' },
];

const wb = buildStaffTemplateWorkbook(defaultUnits);
XLSX.writeFile(wb, outPath);
console.log('Generated Excel template:', outPath);
