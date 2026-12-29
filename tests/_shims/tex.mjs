export function texNum(x, digits = 2) {
    if (!Number.isFinite(x)) return x > 0 ? '\\infty' : x < 0 ? '-\\infty' : '\\text{undefined}';
    const r = Math.round(x * 10 ** digits) / 10 ** digits;
    return Object.is(r, -0) ? '0' : String(r);
}
export function texMatrix(rows, digits = 2) {
    const body = rows.map(r => r.map(v => (typeof v === 'number' ? texNum(v, digits) : v)).join(' & ')).join(' \\\\ ');
    return `\\begin{bmatrix} ${body} \\end{bmatrix}`;
}
