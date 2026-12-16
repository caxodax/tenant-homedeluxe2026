import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getNonImageMediaSecurityHeaders,
  getRequiredPermissionsForPresignPath,
  isFilenameMatchingContentType,
  PRESIGN_MAX_BYTES,
} from '@/lib/r2';
import { hasPermission } from '@/lib/auth/rbac';

test('SEC-02: isFilenameMatchingContentType bloquea XML/SVG/HTML/PDF y mismatches MIME', () => {
  assert.equal(isFilenameMatchingContentType('foto.webp', 'image/webp'), true);
  assert.equal(isFilenameMatchingContentType('FOTO.JPEG', 'image/jpeg'), true);
  assert.equal(isFilenameMatchingContentType('logo.png', 'image/png'), true);
  assert.equal(isFilenameMatchingContentType('anim.gif', 'image/gif'), true);

  assert.equal(isFilenameMatchingContentType('xss.xml', 'image/jpeg'), false);
  assert.equal(isFilenameMatchingContentType('vector.svg', 'image/png'), false);
  assert.equal(isFilenameMatchingContentType('page.html', 'image/webp'), false);
  assert.equal(isFilenameMatchingContentType('doc.pdf', 'image/jpeg'), false);
  assert.equal(isFilenameMatchingContentType('sin_extension', 'image/jpeg'), false);
  assert.equal(isFilenameMatchingContentType('../evil.jpg', 'image/jpeg'), false);
  assert.equal(isFilenameMatchingContentType('foto.png', 'image/jpeg'), false);
  assert.equal(PRESIGN_MAX_BYTES, 5 * 1024 * 1024);
});

test('SEC-02: getRequiredPermissionsForPresignPath exige permisos RBAC acordes a la carpeta', () => {
  const prodPerms = getRequiredPermissionsForPresignPath('products');
  const logoPerms = getRequiredPermissionsForPresignPath('logos');
  const proofPerms = getRequiredPermissionsForPresignPath('proofs');

  assert.equal(prodPerms.some((p) => hasPermission('KITCHEN', p)), false);
  assert.equal(logoPerms.some((p) => hasPermission('KITCHEN', p)), false);
  assert.equal(logoPerms.some((p) => hasPermission('INVENTORY', p)), false);
  assert.equal(prodPerms.some((p) => hasPermission('INVENTORY', p)), true);
  assert.equal(logoPerms.some((p) => hasPermission('MANAGER', p)), true);
  assert.equal(proofPerms.some((p) => hasPermission('CASHIER', p)), true);
});

test('SEC-02: getNonImageMediaSecurityHeaders fuerza attachment + sandbox CSP en XML/JSON/PDF', () => {
  const xmlHeaders = getNonImageMediaSecurityHeaders('tienda/fiscal/doc.xml', 'application/xml; charset=utf-8');
  assert.equal(xmlHeaders['Content-Disposition'], 'attachment; filename="doc.xml"');
  assert.equal(xmlHeaders['Content-Security-Policy'], "sandbox; default-src 'none'");

  const pdfHeaders = getNonImageMediaSecurityHeaders('tienda/fiscal/fact.pdf', 'application/pdf');
  assert.equal(pdfHeaders['Content-Disposition'], 'attachment; filename="fact.pdf"');
  assert.equal(pdfHeaders['Content-Security-Policy'], "sandbox; default-src 'none'");

  const jsonHeaders = getNonImageMediaSecurityHeaders('tienda/fiscal/data.json', 'application/json; charset=utf-8');
  assert.equal(jsonHeaders['Content-Disposition'], 'attachment; filename="data.json"');

  assert.deepEqual(getNonImageMediaSecurityHeaders('tienda/products/img.webp', 'image/webp'), {});
});
