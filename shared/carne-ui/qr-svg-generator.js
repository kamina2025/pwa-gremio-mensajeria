/**
 * ECOSISTEMA MACONDO P2P - MOTOR QR SVG ZERO-DEPENDENCY (ISO/IEC 18004)
 * Ubicación: shared/carne-ui/qr-svg-generator.js
 * Modo Byte (0100), Corrección de Errores L, Versiones 1..20, Quiet Zone de 4 módulos.
 */

const QR_CAPACIDAD_L = [0, 17, 32, 53, 78, 106, 134, 154, 192, 230, 271, 321, 367, 425, 458, 520, 586, 644, 718, 792, 858];
const QR_TOTAL_CW = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655, 733, 815, 901, 991, 1085];
const QR_EC_POR_BLOQUE_L = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28];
const QR_BLOQUES_L = [
    null,
    [[1, 19]], [[1, 34]], [[1, 55]], [[1, 80]], [[1, 108]],
    [[2, 68]], [[2, 78]], [[2, 97]], [[2, 116]], [[2, 68], [2, 69]],
    [[4, 81]], [[2, 92], [2, 93]], [[4, 107]], [[3, 115], [1, 116]], [[5, 87], [1, 88]],
    [[5, 98], [1, 99]], [[1, 107], [5, 108]], [[5, 120], [1, 121]], [[3, 113], [4, 114]], [[3, 107], [5, 108]]
];
const QR_ALIGN_CENTERS = [
    [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62],
    [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90]
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenerador(deg) {
    let poly = [1];
    for (let i = 0; i < deg; i++) {
        const next = new Array(poly.length + 1).fill(0);
        const factor = GF_EXP[i];
        for (let j = 0; j < poly.length; j++) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], factor);
        }
        poly = next;
    }
    return poly;
}

function rsCalcularEC(datos, ecLen) {
    const gen = rsGenerador(ecLen);
    const res = new Uint8Array(datos.length + ecLen);
    res.set(datos);
    for (let i = 0; i < datos.length; i++) {
        const coef = res[i];
        if (coef !== 0) {
            for (let j = 0; j < gen.length; j++) {
                res[i + j] ^= gfMul(gen[j], coef);
            }
        }
    }
    return res.slice(datos.length);
}

/**
 * Genera un código QR en SVG de alto contraste (#000000 sobre #ffffff)
 */
export function generarQRSVG(texto, tamanoPx = 244) {
    const bytes = new TextEncoder().encode(texto);
    let version = 1;
    while (version <= 20 && QR_CAPACIDAD_L[version] < bytes.length) version++;
    if (version > 20) {
        throw new Error("El payload supera la capacidad máxima del QR (V20).");
    }

    // 1. Flujo de bits (Modo Byte 0100)
    const bits = [];
    const pushBits = (val, len) => {
        for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };
    pushBits(0b0100, 4);
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);

    const totalDataCw = QR_TOTAL_CW[version] - QR_BLOQUES_L[version].reduce((acc, [cnt]) => acc + cnt * QR_EC_POR_BLOQUE_L[version], 0);
    const maxBits = totalDataCw * 8;
    pushBits(0, Math.min(4, maxBits - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCw = [];
    for (let i = 0; i < bits.length; i += 8) {
        let byteVal = 0;
        for (let j = 0; j < 8; j++) byteVal = (byteVal << 1) | bits[i + j];
        dataCw.push(byteVal);
    }
    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    while (dataCw.length < totalDataCw) {
        dataCw.push(padBytes[padIdx % 2]);
        padIdx++;
    }

    // 2. Bloques Reed-Solomon e intercalado
    const bloquesData = [];
    const bloquesEc = [];
    const ecLen = QR_EC_POR_BLOQUE_L[version];
    let offset = 0;
    for (const [cant, tamData] of QR_BLOQUES_L[version]) {
        for (let b = 0; b < cant; b++) {
            const slice = dataCw.slice(offset, offset + tamData);
            offset += tamData;
            bloquesData.push(slice);
            bloquesEc.push(rsCalcularEC(slice, ecLen));
        }
    }

    const codewordsFinales = [];
    const maxDataLen = Math.max(...bloquesData.map((b) => b.length));
    for (let i = 0; i < maxDataLen; i++) {
        for (const b of bloquesData) if (i < b.length) codewordsFinales.push(b[i]);
    }
    for (let i = 0; i < ecLen; i++) {
        for (const ec of bloquesEc) if (i < ec.length) codewordsFinales.push(ec[i]);
    }

    // 3. Construir matriz QR
    const size = version * 4 + 17;
    const modulos = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const esFuncion = Array.from({ length: size }, () => new Uint8Array(size));

    const setFunc = (r, c, val) => {
        if (r >= 0 && r < size && c >= 0 && c < size) {
            modulos[r][c] = val;
            esFuncion[r][c] = 1;
        }
    };

    const dibujarFinder = (r0, c0) => {
        for (let dr = -1; dr <= 7; dr++) {
            for (let dc = -1; dc <= 7; dc++) {
                const enBorde = dr === -1 || dr === 7 || dc === -1 || dc === 7;
                const enAnillo = dr === 0 || dr === 6 || dc === 0 || dc === 6;
                const enCentro = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
                setFunc(r0 + dr, c0 + dc, !enBorde && (enAnillo || enCentro) ? 1 : 0);
            }
        }
    };

    dibujarFinder(0, 0);
    dibujarFinder(0, size - 7);
    dibujarFinder(size - 7, 0);

    const centros = QR_ALIGN_CENTERS[version];
    for (const r of centros) {
        for (const c of centros) {
            if (esFuncion[r][c]) continue;
            for (let dr = -2; dr <= 2; dr++) {
                for (let dc = -2; dc <= 2; dc++) {
                    const val = Math.max(Math.abs(dr), Math.abs(dc)) === 2 || (dr === 0 && dc === 0) ? 1 : 0;
                    setFunc(r + dr, c + dc, val);
                }
            }
        }
    }

    for (let i = 8; i < size - 8; i++) {
        setFunc(6, i, i % 2 === 0 ? 1 : 0);
        setFunc(i, 6, i % 2 === 0 ? 1 : 0);
    }
    setFunc(size - 8, 8, 1);

    for (let i = 0; i < 9; i++) {
        if (i !== 6) {
            esFuncion[8][i] = 1;
            esFuncion[i][8] = 1;
        }
    }
    for (let i = 0; i < 8; i++) {
        esFuncion[8][size - 1 - i] = 1;
        esFuncion[size - 1 - i][8] = 1;
    }
    if (version >= 7) {
        let rem = version;
        for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
        const vBits = (version << 12) | rem;
        for (let i = 0; i < 18; i++) {
            const bit = (vBits >>> i) & 1;
            const r = Math.floor(i / 3);
            const c = size - 11 + (i % 3);
            setFunc(r, c, bit);
            setFunc(c, r, bit);
        }
    }

    // 4. Zig-zag + Máscara 0 ((r + c) % 2 === 0)
    const bitStream = [];
    for (const cw of codewordsFinales) {
        for (let b = 7; b >= 0; b--) bitStream.push((cw >>> b) & 1);
    }

    let bitIdx = 0;
    let haciaArriba = true;
    for (let col = size - 1; col > 0; col -= 2) {
        if (col === 6) col--;
        for (let step = 0; step < size; step++) {
            const r = haciaArriba ? size - 1 - step : step;
            for (let dc = 0; dc < 2; dc++) {
                const c = col - dc;
                if (!esFuncion[r][c]) {
                    const rawBit = bitIdx < bitStream.length ? bitStream[bitIdx++] : 0;
                    const maskBit = (r + c) % 2 === 0 ? 1 : 0;
                    modulos[r][c] = rawBit ^ maskBit;
                }
            }
        }
        haciaArriba = !haciaArriba;
    }

    // 5. Format Info (ECC L = 01, Mask 0 = 000 -> 0x77c4)
    const fmt = 0x77c4;
    const coordsA = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
    const coordsB = [[size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8], [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1]];
    for (let i = 0; i < 15; i++) {
        const bit = (fmt >>> i) & 1;
        modulos[coordsA[i][0]][coordsA[i][1]] = bit;
        modulos[coordsB[i][0]][coordsB[i][1]] = bit;
    }

    // 6. Renderizado SVG con Quiet Zone (4 módulos) y negro puro (#000000) para lectura óptica óptima
    const quiet = 4;
    const total = size + quiet * 2;
    let rects = "";
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            if (modulos[r][c] === 1) {
                rects += `<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1" />`;
            }
        }
    }

    return `
        <svg xmlns="http://www.w3.org/2000/svg"
             viewBox="0 0 ${total} ${total}"
             width="${tamanoPx}"
             height="${tamanoPx}"
             shape-rendering="crispEdges"
             style="background:#ffffff; border-radius:10px; padding:8px; display:block; margin:0 auto; max-width:100%; height:auto; box-sizing:border-box; box-shadow:0 0 0 4px #ffffff;">
            <rect width="${total}" height="${total}" fill="#ffffff" />
            <g fill="#000000">${rects}</g>
        </svg>
    `;
}