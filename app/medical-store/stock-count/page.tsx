"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Box, Text } from "@chakra-ui/react";

// The stock count is now the "Stock count" tab of the Stock adjustments page. This address is kept so old
// bookmarks and links still land in the right place.
export default function StockCountRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/medical-store/adjustments?tab=count");
  }, [router]);
  return (
    <Box p="8">
      <Text color="#607d76" fontSize="sm">Opening the stock count…</Text>
    </Box>
  );
}
