# Mostrar el IVA en el presupuesto de la propuesta

**Tipo:** mejora pequeña · **Área:** diseñador de muebles (presupuesto)

## Descripción
Hoy el presupuesto de la propuesta muestra subtotal, imprevistos y total, pero no el IVA. El diseñador necesita ver el total con IVA (21 %) para poder enviar el precio final al cliente.

## Lo que se espera
- En la pestaña «Presupuesto» (propuesta pendiente y propuesta guardada) se muestra una línea «IVA (21 %)» y el «Total con IVA».
- El cálculo lo hace el servidor al guardar y la interfaz muestra el mismo valor.
- Si el presupuesto ya guardado no tiene IVA (versiones anteriores), la interfaz lo calcula sin romperse.

## Fuera de alcance
- Otros tipos de IVA, retenciones o descuentos.
- Cambiar el prompt del agente.
