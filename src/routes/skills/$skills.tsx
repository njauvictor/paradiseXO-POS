import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/skills/$skills')({
  component: RouteComponent,
})

function RouteComponent() {
  const {skills} = Route.useParams();
  return <div>Hello "/skills/{skills}"!</div>
}
