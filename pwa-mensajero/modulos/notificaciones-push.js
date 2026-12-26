/**
 * PROTOCOLO MACONDO - SUSCRIPCIÓN WEB PUSH (VAPID)
 * Guardar la suscripción bajo /push_suscripciones/{codigoMcn} en Firebase RTDB
 */

import { guardarRegistroFirebase } from "./firebase-pool-config.js";

// Reemplaza por tu clave pública VAPID generada en el backend PHP
const VAPID_PUBLIC_KEY = "TU_CLAVE_PUBLICA_VAPID_BASE64URL";

function urlBase64ToUint8Array(base64String) {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
        outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
}

/**
 * Debe invocarse SIEMPRE desde un clic del usuario (por ejemplo, botón "Activar alertas").
 */
export async function activarAlertasPushMensajero(codigoMcn) {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
        return { ok: false, motivo: "Navegador sin soporte Web Push" };
    }

    const permiso = await Notification.requestPermission();
    if (permiso !== "granted") {
        return { ok: false, motivo: "Permiso de notificaciones denegado" };
    }

    const registro = await navigator.serviceWorker.ready;
    let suscripcion = await registro.pushManager.getSubscription();

    if (!suscripcion) {
        suscripcion = await registro.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
        });
    }

    const clave = String(codigoMcn || "SIN_CODIGO").trim().toUpperCase();
    await guardarRegistroFirebase("push_suscripciones", clave, {
        codigoMcn: clave,
        subscription: suscripcion.toJSON(),
        actualizadoAt: new Date().toISOString()
    });

    return { ok: true, suscripcion: suscripcion.toJSON() };
}

/**
 * Escucha cuando el mensajero toca la notificación push con la PWA ya abierta
 * y refresca el pool para que dispare el modal forzoso.
 */
export function enlazarAperturaDesdePush() {
    if (!("serviceWorker" in navigator)) return;

    navigator.serviceWorker.addEventListener("message", (event) => {
        if (event.data?.type === "ABRIR_MODAL_PEDIDO") {
            if (typeof window.sincronizarYRenderizarPool === "function") {
                window.sincronizarYRenderizarPool();
            }
        }
    });
}