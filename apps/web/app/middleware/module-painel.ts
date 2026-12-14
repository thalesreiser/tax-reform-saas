// Dashboard pages need the office's `painel` add-on (BE-04.3, RF-25). Without it the API answers
// 403 MODULE_NOT_ENABLED, so the page is not opened: the user goes back to the client's page,
// where the dashboard buttons are hidden. Runs after `auth`.
export default defineNuxtRouteMiddleware(async (to) => {
  const { data: office } = await useOffice()
  if (hasModule(office.value, "painel")) return
  const id = typeof to.params.id === "string" ? to.params.id : ""
  return navigateTo(id === "" ? "/clientes" : `/clientes/${id}`)
})
