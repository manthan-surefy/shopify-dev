import "@shopify/ui-extensions/preact";
import {render} from 'preact';
import {useState} from 'preact/hooks';

export default async () => {
  render(<Extension />, document.body);
}

function Extension() {
  const {data} = shopify;
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handlePrint = async (type) => {
    if (isLoading) return;
    setIsLoading(true);
    setErrorMsg('');

    try {
      // Extract numerical IDs from shopify GIDs
      // e.g. "gid://shopify/Order/12345" -> "12345"
      const selectedIds = data.selected
        .map(item => item.id.split('/').pop())
        .join(',');

      if (!selectedIds) {
        setErrorMsg('No orders selected');
        setIsLoading(false);
        return;
      }

      // Get the current session identity token (JWT) using a bulletproof fallback chain
      let token = '';
      if (shopify.auth && typeof shopify.auth.idToken === 'function') {
        token = await shopify.auth.idToken();
      } else if (shopify.idToken && typeof shopify.idToken.get === 'function') {
        token = await shopify.idToken.get();
      } else if (shopify.sessionToken && typeof shopify.sessionToken.get === 'function') {
        token = await shopify.sessionToken.get();
      } else {
        console.warn('Shopify token API not found in this environment context.');
      }

      // Fetch the print URL from the app backend using relative path and pass the JWT token in Authorization header
      const response = await fetch(`/api/get-bulk-print-url?ids=${selectedIds}&type=${type}`, {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.error) {
        throw new Error(result.error || 'Failed to generate print session');
      }

      if (result.url) {
        // Open the bulk print layout in a new tab
        window.open(result.url, '_blank');
        shopify.close();
      } else {
        throw new Error('No print URL returned');
      }
    } catch (err) {
      console.error(err);
      setErrorMsg(err.message || 'An error occurred while generating document');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <s-admin-action>
      <s-stack direction="block" gap="large" alignItems="center">
        <s-text style={{ display: 'block', textAlign: 'center', margin: '25px 0 25px 0', fontSize: '14px', color: '#202223' }}>
          Please choose a document type
        </s-text>

        {errorMsg && (
          <s-text style={{ color: '#991b1b', display: 'block', textAlign: 'center', fontSize: '12px' }}>
            Error: {errorMsg}
          </s-text>
        )}

        <s-stack direction="inline" gap="medium" justifyContent="center" alignItems="center" style={{ margin: '15px 0 25px 0' }}>
          <s-button 
            variant="primary"
            disabled={isLoading}
            onClick={() => handlePrint('invoice')}
          >
            {isLoading ? 'Loading...' : 'Print Invoice'}
          </s-button>

          <s-button 
            variant="secondary"
            disabled={isLoading}
            onClick={() => handlePrint('packing_slip')}
          >
            Print Packing slip
          </s-button>

          <s-button 
            variant="secondary"
            disabled={isLoading}
            onClick={() => handlePrint('refund')}
          >
            Print Refund
          </s-button>
        </s-stack>
      </s-stack>

      <s-button slot="secondary-actions" onClick={() => shopify.close()}>
        Cancel
      </s-button>
    </s-admin-action>
  );
}