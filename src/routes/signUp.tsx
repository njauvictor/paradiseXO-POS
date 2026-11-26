import { SignUp } from '#/components/signUp'
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/signUp')({
  component: RouteComponent,
})

function RouteComponent() {
  return (
    <div className="">
        <SignUp />
    </div>
  )
}
