export default async function Product({ params }: { params: Promise<{ id: string }> }) {
  return <h1>Product number {(await params).id}</h1>;
}
