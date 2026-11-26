import { LogIn } from '#/components/logIn'
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/login')({
  component: RouteComponent,
})

function RouteComponent() {
  return (<div>
    <LogIn />
  </div>)
}
