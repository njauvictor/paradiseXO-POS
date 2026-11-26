import { createFileRoute, Link } from '@tanstack/react-router'

const POKE_URL = "https://pokeapi.co/api/v2/pokemon"

export const Route = createFileRoute('/')({ 
  component: App,
  loader: async()=>{
    const response = await fetch(POKE_URL)
    // Parse Data
    const data = await response.json()
    console.log("Loader-data:",data);

    return data
  } 

})

function App() {
  const data = Route.useLoaderData();
    return (
    <main className="page-wrap px-4 pb-8 pt-14">
      <ul className='mt-12 list-none p-0 space-y-5'>
        {data.results.map((
          item: {
            name:string,
            url:string


           }) => (
          <li key={item.name} className="">
          <Link to={`${item.url}`}>
          <div className='border border-zinc-900 py-12 w-64 flex items-center justify-center bg-yellow-500 rounded-2xl mx-6 p-2 text-white text-xl'>
            {item.name}
           </div>
          </Link>
              
                                 
          </li>          
        ))}


      </ul>
 
    </main>
  )
}
