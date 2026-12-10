<?php
/**
 * PROTOCOLO MACONDO - BACKEND DE RELEVO CIEGO & NODO API REST
 * Ubicación: Raíz / api.php
 * Arquitectura: API REST Multimodal con Enrutamiento Agnóstico, Lock I/O y Fallback Resiliente
 */

ob_start();

error_reporting(0);
ini_set('display_errors', '0');

header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS");
header("Access-Control-Allow-Headers: Content-Type, Access-Control-Allow-Headers, Authorization, X-Requested-With, X-Target-File");
header('Content-Type: application/json; charset=utf-8');
header("Cache-Control: no-store, no-cache, must-revalidate");

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

define('POOL_FILE', __DIR__ . '/pool_pedidos.json');
define('TRANSITO_FILE', __DIR__ . '/transito_pedidos.json');
define('FINALIZADOS_FILE', __DIR__ . '/finalizados_pedidos.json');
define('HISTORIAL_FILE', __DIR__ . '/historial_pedidos.json');
define('BODEGA_FILE', __DIR__ . '/bodega_puntos.json');
define('BILLETERA_FILE', __DIR__ . '/billetera_transacciones.json');

function logServidor($mensaje) {
    error_log(date('[Y-m-d H:i:s] ') . $mensaje);
}

function responderJSON($data, $httpCode = 200) {
    http_response_code($httpCode);
    $bufferLength = ob_get_length();
    if ($bufferLength !== false && $bufferLength > 0) {
        ob_clean();
    }
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
    exit;
}

function cargarVariablesEntornoEnv($rutaEnv) {
    if (!file_exists($rutaEnv)) return;
    $lineas = file($rutaEnv, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
    foreach ($lineas as $linea) {
        $lineaLimpia = trim($linea);
        if (empty($lineaLimpia) || strpos($lineaLimpia, '#') === 0) continue;
        if (strpos($lineaLimpia, '=') !== false) {
            list($nombre, $valor) = explode('=', $lineaLimpia, 2);
            $nombreLimpio = trim($nombre);
            $valorLimpio = trim($valor, " \t\n\r\0\x0B\"'");
            putenv("{$nombreLimpio}={$valorLimpio}");
            $_ENV[$nombreLimpio] = $valorLimpio;
        }
    }
}

cargarVariablesEntornoEnv(__DIR__ . '/.env');

/**
 * Lee un archivo JSON de forma segura con bloqueo compartido.
 */
function cargarJSONFile($filename) {
    $path = (strpos($filename, DIRECTORY_SEPARATOR) === 0 || preg_match('/^[A-Za-z]:[\\\\\/]/', $filename))
        ? $filename
        : __DIR__ . DIRECTORY_SEPARATOR . basename($filename);

    if (!file_exists($path)) return [];

    $fp = fopen($path, 'r');
    if (!$fp) return [];

    $contenido = '';
    if (flock($fp, LOCK_SH)) {
        $size = filesize($path);
        $contenido = $size > 0 ? fread($fp, $size) : '';
        flock($fp, LOCK_UN);
    }
    fclose($fp);

    $decodificado = json_decode($contenido, true);
    return is_array($decodificado) ? $decodificado : [];
}

/**
 * Guarda datos en JSON con bloqueo exclusivo (LOCK_EX).
 */
function guardarJSONFile($filename, $data, $forzarObjetoSiVacio = false) {
    $path = (strpos($filename, DIRECTORY_SEPARATOR) === 0 || preg_match('/^[A-Za-z]:[\\\\\/]/', $filename))
        ? $filename
        : __DIR__ . DIRECTORY_SEPARATOR . basename($filename);

    $flags = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT;
    if ($forzarObjetoSiVacio && empty($data)) {
        $flags |= JSON_FORCE_OBJECT;
    }

    $json = json_encode($data, $flags);
    if ($json === false) return false;

    return file_put_contents($path, $json, LOCK_EX) !== false;
}

/**
 * Consulta a la API REST de Google Gemini con fallback secuencial de modelos.
 */
function ejecutarGeneracionGeminiMultimodelo($payloadBody, $apiKey) {
    $keyLimpia = trim($apiKey);

    $candidatos = [
        "gemini-3.6-flash",
        "gemini-2.5-flash",
        "gemini-2.0-flash"
    ];

    if (!isset($payloadBody['generationConfig'])) {
        $payloadBody['generationConfig'] = [
            "response_mime_type" => "application/json"
        ];
    }

    // En XAMPP local sin CA bundle configurado, evitar fallo SSL cURL
    $host = $_SERVER['HTTP_HOST'] ?? '';
    $esEntornoLocal = (strpos($host, 'localhost') !== false || strpos($host, '127.0.0.1') !== false);
    $tieneCaBundle = !empty(ini_get('curl.cainfo')) && file_exists(ini_get('curl.cainfo'));
    $verificarSSL = (!$esEntornoLocal || $tieneCaBundle);

    $ultimoErrorData = null;

    foreach ($candidatos as $modelo) {
        $endpoint = "https://generativelanguage.googleapis.com/v1beta/models/{$modelo}:generateContent?key=" . urlencode($keyLimpia);
        $headers = [
            'Content-Type: application/json',
            'X-goog-api-key: ' . $keyLimpia
        ];

        $ch = curl_init();
        curl_setopt($ch, CURLOPT_URL, $endpoint);
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($payloadBody));
        curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, $verificarSSL);
        curl_setopt($ch, CURLOPT_SSL_VERIFYHOST, $verificarSSL ? 2 : 0);
        curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 10);
        curl_setopt($ch, CURLOPT_TIMEOUT, 30);

        $response = curl_exec($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlError = curl_error($ch);
        curl_close($ch);

        if ($curlError) {
            logServidor("❌ [API_GEMINI_ERROR] cURL con {$modelo}: {$curlError}");
            $ultimoErrorData = ["curl_error" => $curlError, "modelo_probado" => $modelo];
            continue;
        }

        if ($response !== false) {
            $resData = json_decode($response, true);

            if ($httpCode === 200 && is_array($resData) && isset($resData['candidates'][0]['content']['parts'])) {
                $textoResultado = '';
                foreach ($resData['candidates'][0]['content']['parts'] as $part) {
                    if (isset($part['text'])) {
                        $textoResultado .= $part['text'];
                    }
                }

                if (!empty($textoResultado)) {
                    logServidor("✅ [API_GEMINI_SUCCESS] Inferencia exitosa con modelo: {$modelo}");
                    return [
                        'exito' => true,
                        'modelo' => $modelo,
                        'text' => $textoResultado,
                        'usage' => $resData['usageMetadata'] ?? null
                    ];
                }
            }

            logServidor("⚠️ [API_GEMINI_WARN] Fallo HTTP {$httpCode} con modelo {$modelo}.");
            $ultimoErrorData = [
                'modelo_probado' => $modelo,
                'http_code' => $httpCode,
                'response' => $resData ?? $response
            ];

            if ($httpCode === 401 || $httpCode === 402 || $httpCode === 403) {
                break; // No reintentar si la API Key es inválida o no tiene cuota
            }
        }
    }

    return [
        'exito' => false,
        'detalles' => $ultimoErrorData
    ];
}

/**
 * Extrae y normaliza una lista de paradas desde la respuesta JSON de Gemini.
 */
function normalizarArrayPuntosIA($rawText) {
    $limpio = preg_replace('/^```(?:json)?\s*|\s*```$/im', '', trim($rawText));
    $decodificado = json_decode($limpio, true);

    if (json_last_error() !== JSON_ERROR_NONE) {
        if (preg_match('/\[[\s\S]*\]/', $limpio, $matches)) {
            $decodificado = json_decode($matches[0], true);
        }
    }

    if (!is_array($decodificado)) {
        return null;
    }

    // Desempaquetar si Gemini devolvió {"puntos": [...]} o {"entregas": [...]}
    foreach (['puntos', 'entregas', 'paradas', 'items', 'data'] as $claveEnvoltorio) {
        if (isset($decodificado[$claveEnvoltorio]) && is_array($decodificado[$claveEnvoltorio])) {
            $decodificado = $decodificado[$claveEnvoltorio];
            break;
        }
    }

    // Si devolvió un único objeto parada en lugar de un array
    if (isset($decodificado['destinatario']) || isset($decodificado['direccion']) || isset($decodificado['ssc'])) {
        $decodificado = [$decodificado];
    }

    return array_values(array_filter($decodificado, 'is_array'));
}

// DETERMINACIÓN DE MÉTODO Y ACCIÓN GLOBAL
$method = $_SERVER['REQUEST_METHOD'];
$inputJSON = file_get_contents('php://input');
$payload = json_decode($inputJSON, true) ?? [];

if ($method === 'POST' && isset($payload['_method'])) {
    $method = strtoupper($payload['_method']);
}

$action = $_GET['action'] ?? ($_GET['accion'] ?? ($payload['action'] ?? ($payload['accion'] ?? ($_POST['action'] ?? ''))));

logServidor("🌐 [API_PHP]: Solicitud {$method} | Acción: " . ($action ?: 'NINGUNA'));

function procesarEliminacionParada($payload, $idParam = null) {
    $idTarget = trim((string)($idParam ?? ($payload['id'] ?? ($payload['paradaId'] ?? ($payload['ssc'] ?? '')))));
    if (empty($idTarget)) {
        responderJSON(['status' => 'error', 'message' => 'ID de la parada es requerido para eliminar'], 400);
    }

    $paradas = cargarJSONFile(TRANSITO_FILE);

    // Soportar tanto diccionario asociativo por ID como arreglo indexado
    if (isset($paradas[$idTarget])) {
        unset($paradas[$idTarget]);
    } else {
        foreach ($paradas as $key => $p) {
            if (!is_array($p)) continue;
            $idCur = trim((string)($p['id'] ?? ($p['ssc'] ?? $key)));
            if ($idCur === $idTarget) {
                unset($paradas[$key]);
            }
        }
        if (array_is_list($paradas)) {
            $paradas = array_values($paradas);
        }
    }

    guardarJSONFile(TRANSITO_FILE, $paradas, true);
    logServidor("🗑️ [API_PHP]: Parada #{$idTarget} eliminada de transito_pedidos.json");

    responderJSON([
        'status' => 'success',
        'message' => "Parada #{$idTarget} eliminada correctamente del servidor",
        'id' => $idTarget
    ]);
}

// ENRUTADOR PRINCIPAL
switch ($action) {

    case 'obtener_paradas':
    case 'obtener_pedidos':
        $paradas = cargarJSONFile(TRANSITO_FILE);
        if (empty($paradas)) {
            $paradas = cargarJSONFile(POOL_FILE);
        }
        $lista = array_values($paradas);
        responderJSON(['status' => 'success', 'data' => $lista, 'total' => count($lista)]);
        break;

    case 'optimizar_ia_cloud':
        $lote = $payload['lote'] ?? null;
        if (!is_array($lote) || empty($lote)) {
            responderJSON(['status' => 'error', 'message' => 'Se requiere la propiedad "lote" con un arreglo válido.'], 400);
        }

        $apiKeyGemini = getenv('GEMINI_API_KEY') ?: ($_ENV['GEMINI_API_KEY'] ?? '');

        if (empty($apiKeyGemini)) {
            logServidor("⚠️ [API_PHP]: GEMINI_API_KEY no configurada. Retornando vector ordenado por fallback.");
            responderJSON([
                'status' => 'success',
                'lote_optimizado' => $lote,
                'nodo' => 'LOCAL_FALLBACK_NO_KEY'
            ]);
        }

        $promptOpt = "Eres un copiloto telemático experto en entregas en Cali, Colombia. " .
                     "Ordena secuencialmente las siguientes paradas para minimizar el tiempo de viaje: " . json_encode($lote) . ". " .
                     "Devuelve únicamente el array JSON de objetos con el mismo esquema y orden optimizado.";

        $bodyData = [
            "contents" => [
                ["parts" => [["text" => $promptOpt]]]
            ]
        ];

        $resultado = ejecutarGeneracionGeminiMultimodelo($bodyData, $apiKeyGemini);

        if ($resultado['exito']) {
            $optimizados = normalizarArrayPuntosIA($resultado['text']);
            if (is_array($optimizados) && !empty($optimizados)) {
                responderJSON([
                    'status' => 'success',
                    'lote_optimizado' => $optimizados,
                    'modelo' => $resultado['modelo']
                ]);
            }
        }

        responderJSON([
            'status' => 'success',
            'lote_optimizado' => $lote,
            'nodo' => 'LOCAL_FALLBACK_CLOUD_ERROR'
        ]);
        break;

    case 'extraer_puntos_documento':
        if (!isset($payload['file_data']) || !isset($payload['mime_type'])) {
            responderJSON(['status' => 'error', 'message' => 'Estructura de archivo no válida. Se requiere file_data y mime_type.'], 400);
        }

        $apiKeyGemini = getenv('GEMINI_API_KEY') ?: ($_ENV['GEMINI_API_KEY'] ?? '');

        if (empty($apiKeyGemini)) {
            logServidor("❌ [API_PHP]: GEMINI_API_KEY no configurada en .env.");
            responderJSON([
                'status' => 'error',
                'message' => 'GEMINI_API_KEY no configurada en el archivo .env del servidor.'
            ], 503);
        }

        $promptText = "Actúa como un extractor de datos logísticos exacto para tirillas médicas y planillas en Cali, Colombia. " .
                      "Analiza el documento o imagen adjunta y extrae todas las entregas. " .
                      "Devuelve EXCLUSIVAMENTE un array JSON de objetos con las claves: " .
                      "ssc, destinatario, direccion, telefono, puntoOrigen, cuotaModeradora, carga.";

        $bodyData = [
            "contents" => [
                [
                    "parts" => [
                        ["text" => $promptText],
                        [
                            "inline_data" => [
                                "mime_type" => $payload['mime_type'],
                                "data" => $payload['file_data']
                            ]
                        ]
                    ]
                ]
            ]
        ];

        $resultado = ejecutarGeneracionGeminiMultimodelo($bodyData, $apiKeyGemini);

        if (!$resultado['exito']) {
            $httpStatus = (int)($resultado['detalles']['http_code'] ?? 502);
            if ($httpStatus < 400 || $httpStatus > 599) $httpStatus = 502;

            responderJSON([
                'status' => 'error',
                'message' => 'Fallo al procesar el documento en la nube. Verifique la API Key o límites de cuota.',
                'detalles' => $resultado['detalles']
            ], $httpStatus);
        }

        $parsedPuntos = normalizarArrayPuntosIA($resultado['text']);

        if (is_array($parsedPuntos) && count($parsedPuntos) > 0) {
            responderJSON([
                'status' => 'success',
                'modelo' => $resultado['modelo'],
                'puntos' => $parsedPuntos
            ]);
        } else {
            responderJSON([
                'status' => 'error',
                'message' => 'La IA no devolvió registros válidos interpretables.',
                'raw' => $resultado['text']
            ], 422);
        }
        break;

    case 'actualizar_parada':
    case 'mutar_estado':
        $idTarget = trim((string)($payload['id'] ?? ($payload['ssc'] ?? '')));
        if (empty($idTarget)) {
            responderJSON(['status' => 'error', 'message' => 'ID o SSC de la parada es requerido'], 400);
        }

        $paradas = cargarJSONFile(TRANSITO_FILE);
        $payload['id'] = $idTarget;
        $payload['updated_at'] = date('c');

        if (isset($paradas[$idTarget]) && is_array($paradas[$idTarget])) {
            $paradas[$idTarget] = array_merge($paradas[$idTarget], $payload);
        } else {
            $encontrado = false;
            foreach ($paradas as $key => &$p) {
                if (!is_array($p)) continue;
                $idCur = trim((string)($p['id'] ?? ($p['ssc'] ?? '')));
                if ($idCur === $idTarget) {
                    $p = array_merge($p, $payload);
                    $encontrado = true;
                    break;
                }
            }
            unset($p);

            if (!$encontrado) {
                $paradas[$idTarget] = $payload;
            }
        }

        guardarJSONFile(TRANSITO_FILE, $paradas, true);
        logServidor("💾 [API_PHP]: Parada #{$idTarget} actualizada en transito_pedidos.json");

        responderJSON([
            'status' => 'success',
            'message' => 'Parada actualizada correctamente en el servidor',
            'parada' => $payload
        ]);
        break;

    case 'guardar_paradas':
        $lista = $payload['paradas'] ?? ($payload['puntos'] ?? $payload);
        if (!is_array($lista)) {
            responderJSON(['status' => 'error', 'message' => 'Formato de paradas no válido'], 400);
        }

        guardarJSONFile(TRANSITO_FILE, $lista, true);
        logServidor("💾 [API_PHP]: Guardado masivo de " . count($lista) . " paradas");

        responderJSON([
            'status' => 'success',
            'message' => 'Lista de paradas persistida exitosamente',
            'count' => count($lista)
        ]);
        break;

    case 'eliminar_parada':
    case 'eliminar_parada_remoto':
        $idParam = $_GET['id'] ?? ($_GET['ssc'] ?? null);
        procesarEliminacionParada($payload, $idParam);
        break;

    // --- COMPATIBILIDAD CON SUBSISTEMA BODEGA ---
    case 'comprar_creditos_bodega':
        if (!isset($payload['bodega_id'], $payload['creditos'], $payload['monto_cop'])) {
            responderJSON(['error' => 'DATOS_COMPRA_INCOMPLETOS'], 400);
        }
        $recibo = [
            'id_tx' => 'TX-CRD-' . uniqid(),
            'bodega_id' => $payload['bodega_id'],
            'tipo' => 'RECARGA_CREDITOS',
            'creditos_adquiridos' => (int)$payload['creditos'],
            'monto_cop' => (int)$payload['monto_cop'],
            'metodo' => $payload['metodo'] ?? 'NEQUI_PROVISIONAL',
            'fecha' => date('c')
        ];
        $transacciones = cargarJSONFile(BILLETERA_FILE);
        $transacciones[] = $recibo;
        if (!guardarJSONFile(BILLETERA_FILE, $transacciones)) {
            responderJSON(['error' => 'ERROR_ESCRITURA_BILLETERA'], 500);
        }
        responderJSON(['status' => 'SUCCESS', 'msg' => 'CREDITOS_RECARGADOS', 'transaccion' => $recibo]);
        break;

    case 'crear_punto_bodega':
        if (!isset($payload['bodega_id'], $payload['latitud'], $payload['longitud'])) {
            responderJSON(['error' => 'DATOS_BODEGA_INCOMPLETOS'], 400);
        }
        $tarifaAporte = 500;
        $nuevoPunto = [
            'id' => 'PNT-' . uniqid(),
            'bodega_id' => $payload['bodega_id'],
            'alias' => $payload['alias'] ?? 'Punto sin nombre',
            'latitud' => $payload['latitud'],
            'longitud' => $payload['longitud'],
            'tarifa_aplicada' => $tarifaAporte,
            'fecha_creacion' => date('c')
        ];
        $puntos = cargarJSONFile(BODEGA_FILE);
        $puntos[] = $nuevoPunto;
        if (!guardarJSONFile(BODEGA_FILE, $puntos)) {
            responderJSON(['error' => 'ERROR_ESCRITURA_BODEGA'], 500);
        }
        responderJSON(['status' => 'SUCCESS', 'msg' => 'PUNTO_BODEGA_REGISTRADO', 'punto' => $nuevoPunto, 'aporte_desarrollador' => $tarifaAporte]);
        break;

    case 'obtener_billetera_bodega':
        $bodegaId = $_GET['bodega_id'] ?? '';
        $transacciones = cargarJSONFile(BILLETERA_FILE);
        if ($bodegaId !== '') {
            $transacciones = array_values(array_filter($transacciones, function ($tx) use ($bodegaId) {
                return isset($tx['bodega_id']) && $tx['bodega_id'] === $bodegaId;
            }));
        }
        responderJSON($transacciones);
        break;

    default:
        // Soporte para consultas GET directas sobre pool_pedidos.json sin parámetro action
        if ($method === 'GET' && empty($action)) {
            $pool = cargarJSONFile(POOL_FILE);
            $disponibles = array_filter($pool, function ($lote) {
                return is_array($lote) && (($lote['estado'] ?? 'POOL_DISPONIBLE') === 'POOL_DISPONIBLE');
            });
            responderJSON($disponibles ?: new stdClass());
        }

        logServidor("⚠️ [API_PHP_404]: Acción no reconocida -> " . var_export($action, true));
        responderJSON([
            "status" => "error",
            "message" => "Acción no reconocida en el servidor api.php",
            "action_recibida" => $action
        ], 404);
        break;
}