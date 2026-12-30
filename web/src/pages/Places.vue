<template><PlaceEditDialog show @update:show="router.push('/gallery')" /></template>
<script setup lang="ts">
import { useRouter } from 'vue-router'
import PlaceEditDialog from '../components/gallery/PlaceEditDialog.vue'
const router = useRouter()
</script>
