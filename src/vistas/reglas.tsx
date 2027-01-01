import { eur, porcentaje } from "@/lib/formato";
import type { Sesion } from "@/lib/tipos-vista";
import { Seccion } from "./piezas";

export function VistaReglas({ s }: { s: Sesion }) {
  return (
    <div className="max-w-2xl space-y-8">
      <h1 className="titular">Nadie compra a un precio que ya conoce</h1>
      <Seccion titulo="La partida">
        <p>Empiezas con {eur(s.capital_inicial)} ficticios. Gana quien tenga más rentabilidad en euros. No hay dinero real ni conexión con ningún bróker, y nada de lo que ves aquí es una recomendación.</p>
      </Seccion>
      <Seccion titulo="Cuándo se ejecuta una orden">
        <p>Al cierre de su bolsa, salvo que fijes un precio. Si la envías antes del cierre de hoy, vale el de hoy; si no, el de la siguiente sesión. En las bolsas donde no podemos confirmar las medias sesiones, el límite es la apertura. Puedes cancelar hasta ese límite.</p>
        <p className="mt-3">En cada cierre van primero las ventas y luego las compras, por orden de envío. Una venta en Tokio puede pagar una compra en Nueva York el mismo día, pero no al revés.</p>
      </Seccion>
      <Seccion titulo="Comprar o vender a tu precio">
        <p>También puedes fijar un precio límite. La compra se ejecuta cuando la acción baja hasta ese precio, y la venta cuando sube hasta él. Si la bolsa abre a un precio mejor que el tuyo, se aplica el de apertura. La orden sigue activa todos los días que haga falta, hasta que se cumpla o la canceles.</p>
        <p className="mt-3">Puedes enviarla en cualquier momento. Ese primer día solo cuentan los precios posteriores al envío, en tramos de cinco minutos; los demás días, el mínimo y el máximo de la sesión. Si faltan los precios del primer día, empieza a contar en la sesión siguiente. En las bolsas sin medias sesiones confirmadas, el cierre de ese primer día no cuenta.</p>
        <p className="mt-3">El resultado se ve a la mañana siguiente. Por eso, cancelarla con la bolsa abierta no deshace un precio que ya se había alcanzado; el tramo de cinco minutos en que la cancelas cuenta entero. El efectivo no se reserva, y la operación se anota en el cierre de esa sesión, en el mismo turno que las demás.</p>
      </Seccion>
      <Seccion titulo="Cuándo se rechaza o caduca">
        <p>Si no hay efectivo o acciones suficientes, se rechaza entera. Si el valor no negocia, una orden al cierre espera a la sesión siguiente y caduca tras {s.sesiones_caducidad}. Una con precio límite solo caduca si el valor deja de tener precios. No hay posiciones cortas, préstamos ni opciones.</p>
      </Seccion>
      <Seccion titulo="Comisiones y divisas">
        <p>Cada operación paga un {porcentaje(s.comision, 1)}{Number(s.coste_cambio) > 0 ? `, más un ${porcentaje(s.coste_cambio, 2)} si cotiza en otra divisa` : ""}. Tu efectivo está siempre en euros: al comprar se cambia a la divisa del valor con el tipo de referencia del BCE de ese día, y al vender vuelve a euros. Mientras tanto, la divisa también te hace ganar o perder.</p>
      </Seccion>
      <Seccion titulo="Dividendos y splits">
        <p>Los dividendos se abonan brutos, en euros, en la fecha ex-dividendo: cobra quien tenía la acción al cierre anterior. Los splits ajustan solos el número de acciones y el precio medio.</p>
      </Seccion>
      <Seccion titulo="Qué ven los demás">
        <p>Tu cartera y tus operaciones ejecutadas. Las órdenes pendientes solo las ves tú.</p>
      </Seccion>
    </div>
  );
}
